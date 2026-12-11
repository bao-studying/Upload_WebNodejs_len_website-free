require('dotenv').config();
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { Job, Log } = require('./lib/models');
const { render } = require('./lib/template');
const { zaloChats } = require('./lib/notify');
const scheduler = require('./lib/scheduler');
const wake = require('./lib/wake');

const app = express();
app.use(express.json({ limit: '200kb' }));

// Render dùng endpoint này để kiểm tra sống; cũng dùng cho UptimeRobot giữ server không ngủ
app.get('/health', (_, res) => res.json({ ok: true }));

app.use(express.static(path.join(__dirname, 'public')));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function clean(b) {
  const recipients = (Array.isArray(b.recipients) ? b.recipients : String(b.recipients || '').split(/[,;\s]+/)).map((s) => s.trim()).filter(Boolean);
  const days = [...new Set((b.days || []).map(Number))].filter((d) => d >= 0 && d <= 6);
  const monthDays = [...new Set((b.monthDays || []).map(Number))].filter((d) => d >= 1 && d <= 31).sort((x, y) => x - y);
  const bad = recipients.find((e) => !EMAIL.test(e));
  if (!String(b.name || '').trim()) throw new Error('Nhập tên lịch gửi');
  if (!recipients.length) throw new Error('Nhập ít nhất 1 email nhận');
  if (bad) throw new Error(`Email không hợp lệ: ${bad}`);
  if (!days.length && !monthDays.length) throw new Error('Chọn ít nhất 1 ngày gửi');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '')) throw new Error('Giờ gửi không hợp lệ');
  if (!String(b.subject || '').trim() || !String(b.content || '').trim()) throw new Error('Nhập tiêu đề và nội dung');
  // Tên người gửi: bỏ ký tự có thể làm hỏng header From, tối đa 60 ký tự
  const senderName = String(b.senderName || '').replace(/[<>"\r\n]/g, '').trim().slice(0, 60);
  return { name: b.name.trim(), recipients, senderName, days, monthDays, time: b.time, subject: b.subject, content: b.content, active: b.active !== false };
}
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: e.message }); }
};
const found = (doc) => { if (!doc) throw new Error('Không tìm thấy lịch gửi'); return doc; };

// Đồng bộ lịch đánh thức trên cron-job.org cho 1 lịch gửi. Lỗi không làm hỏng việc lưu lịch: ghi vào wakeError để giao diện báo
async function syncWake(doc) {
  let wakeJobId = doc.wakeJobId;
  let wakeAt = doc.wakeAt || '';
  let wakeError = '';
  try {
    const r = await wake.syncJob(doc);
    if (r) { wakeJobId = r.jobId; wakeAt = r.wakeAt; }
  } catch (e) {
    wakeError = e.message;
    console.error('[wake]', e.message);
  }
  if (wakeJobId === doc.wakeJobId && wakeAt === (doc.wakeAt || '') && wakeError === (doc.wakeError || '')) return doc;
  return (await Job.findByIdAndUpdate(doc._id, { wakeJobId, wakeAt, wakeError }, { new: true })) || doc;
}

// Khi server khởi động: chỉ đồng bộ lịch chưa có lịch đánh thức, đang lỗi hoặc lệch giờ (tiết kiệm giới hạn API của cron-job.org)
async function autoSyncWake() {
  if (!wake.status().configured) return;
  await wake.syncKeepAlive();
  let created = false;
  for (const job of await Job.find()) {
    const want = wake.wakeSchedule(job).wakeAt;
    if (job.wakeJobId && !job.wakeError && job.wakeAt === want) continue;
    if (created) await wake.sleep(1200);
    created = !job.wakeJobId;
    await syncWake(job);
  }
}

app.get('/api/jobs', wrap(() => Job.find().sort({ createdAt: -1 })));
app.post('/api/jobs', wrap(async (req) => syncWake(await Job.create(clean(req.body)))));
app.put('/api/jobs/:id', wrap(async (req) => syncWake(found(await Job.findByIdAndUpdate(req.params.id, clean(req.body), { new: true })))));
app.delete('/api/jobs/:id', wrap(async (req) => {
  const doc = await Job.findById(req.params.id);
  let warn = '';
  if (doc) {
    try { await wake.removeJob(doc); } catch (e) { warn = `Đã xóa lịch gửi nhưng chưa xóa được lịch đánh thức trên cron-job.org (${e.message})`; console.error('[wake]', e.message); }
    await Job.findByIdAndDelete(req.params.id);
  }
  return { ok: true, warn };
}));

// Trạng thái tính năng đánh thức + nút "Đồng bộ lại" (tạo/sửa lại toàn bộ lịch đánh thức)
app.get('/api/wake', wrap(() => wake.status()));
app.post('/api/wake/sync', wrap(async () => {
  if (!wake.status().configured) throw new Error('Chưa cấu hình: cần CRONJOB_API_KEY trên Render (và RENDER_EXTERNAL_URL hoặc PUBLIC_URL)');
  let ok = 0;
  const errors = [];
  await wake.syncKeepAlive();
  let created = false;
  for (const job of await Job.find()) {
    if (created) await wake.sleep(1200); // cron-job.org: tạo mới tối đa 1 lệnh/giây
    created = !job.wakeJobId;
    const after = await syncWake(job);
    if (after.wakeError) errors.push({ name: job.name, error: after.wakeError }); else ok++;
  }
  return { ok, failed: errors.length, errors };
}));
app.post('/api/jobs/:id/run', wrap(async (req) => {
  const to = String(req.body?.to || '').trim();
  if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw Object.assign(new Error('Email không hợp lệ'), { status: 400 });
  return scheduler.runJob(found(await Job.findById(req.params.id)), true, to);
}));
app.post('/api/preview', wrap((req) => {
  const tz = process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
  return { subject: render(req.body.subject, tz), content: render(req.body.content, tz) };
}));
app.get('/api/zalo/chats', wrap(() => zaloChats()));
app.get('/api/logs', wrap((req) => Log.find().sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 30, 500))));
// Trạng thái cấu hình (không lộ khóa bí mật)
app.get('/api/status', wrap(() => ({
  brevo: !!(process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL),
  zaloToken: !!process.env.ZALO_BOT_TOKEN,
  zaloChat: !!process.env.ZALO_CHAT_ID,
  tz: process.env.TZ_NAME || 'Asia/Ho_Chi_Minh',
  version: require('./package.json').version,
})));


(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Thiếu MONGODB_URI');
  await mongoose.connect(process.env.MONGODB_URI);
  app.listen(process.env.PORT || 3000, () => console.log('Server chạy'));
  scheduler.start();
  autoSyncWake().catch((e) => console.error('[wake]', e.message));
})().catch((e) => { console.error(e.message); process.exit(1); });
