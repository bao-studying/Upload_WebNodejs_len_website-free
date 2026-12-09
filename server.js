require('dotenv').config();
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { Job, Log, Mail } = require('./lib/models');
const { render, parts } = require('./lib/template');
const { zaloChats } = require('./lib/notify');
const scheduler = require('./lib/scheduler');

const app = express();
app.use(express.json({ limit: '200kb' }));

// Render dùng endpoint này để kiểm tra sống; cũng dùng cho UptimeRobot giữ server không ngủ
app.get('/health', (_, res) => res.json({ ok: true }));

app.use(express.static(path.join(__dirname, 'public')));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function clean(b) {
  const recipients = (Array.isArray(b.recipients) ? b.recipients : String(b.recipients || '').split(/[,;\s]+/)).map((s) => s.trim()).filter(Boolean);
  const days = [...new Set((b.days || []).map(Number))].filter((d) => d >= 0 && d <= 6);
  const bad = recipients.find((e) => !EMAIL.test(e));
  if (!String(b.name || '').trim()) throw new Error('Nhập tên lịch gửi');
  if (!recipients.length) throw new Error('Nhập ít nhất 1 email nhận');
  if (bad) throw new Error(`Email không hợp lệ: ${bad}`);
  if (!days.length) throw new Error('Chọn ít nhất 1 ngày trong tuần');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '')) throw new Error('Giờ gửi không hợp lệ');
  if (!String(b.subject || '').trim() || !String(b.content || '').trim()) throw new Error('Nhập tiêu đề và nội dung');
  return { name: b.name.trim(), recipients, days, time: b.time, subject: b.subject, content: b.content, active: b.active !== false };
}
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: e.message }); }
};
const found = (doc) => { if (!doc) throw new Error('Không tìm thấy lịch gửi'); return doc; };

app.get('/api/jobs', wrap(() => Job.find().sort({ createdAt: -1 })));
app.post('/api/jobs', wrap((req) => Job.create(clean(req.body))));
app.put('/api/jobs/:id', wrap(async (req) => found(await Job.findByIdAndUpdate(req.params.id, clean(req.body), { new: true }))));
app.delete('/api/jobs/:id', wrap(async (req) => { await Job.findByIdAndDelete(req.params.id); return { ok: true }; }));
app.post('/api/jobs/:id/run', wrap(async (req) => scheduler.runJob(found(await Job.findById(req.params.id)), true)));
app.post('/api/preview', wrap((req) => {
  const tz = process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
  return { subject: render(req.body.subject, tz), content: render(req.body.content, tz) };
}));
app.get('/api/zalo/chats', wrap(() => zaloChats()));
app.get('/api/logs', wrap(() => Log.find().sort({ createdAt: -1 }).limit(30)));

// Trang xem lại 1 mail đã gửi (link nằm trong tin Zalo). Token ngẫu nhiên nên không đoán được; mail tự xóa sau 30 ngày
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
app.get('/mail/:token', async (req, res) => {
  res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  const m = /^[a-f0-9]{24,64}$/.test(req.params.token) ? await Mail.findOne({ token: req.params.token }).catch(() => null) : null;
  if (!m) return res.status(404).send('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font-family:Arial,sans-serif;padding:24px">Không tìm thấy mail (có thể đã quá 30 ngày nên bị xóa).</p>');
  const p = parts(m.createdAt, process.env.TZ_NAME || 'Asia/Ho_Chi_Minh');
  res.send(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(m.subject)}</title>
<style>body{font-family:Arial,sans-serif;background:#f4f5f7;margin:0;padding:16px;color:#222}.c{max-width:680px;margin:0 auto;background:#fff;border-radius:10px;padding:20px 24px;box-shadow:0 1px 4px rgba(0,0,0,.08)}h1{font-size:18px;margin:0 0 12px}.m{font-size:13px;color:#555;line-height:1.7;border-bottom:1px solid #eee;padding-bottom:12px;margin-bottom:16px}.b{font-size:15px;line-height:1.6;white-space:pre-wrap;word-break:break-word}</style></head>
<body><div class="c"><h1>${esc(m.subject)}</h1><div class="m"><div><b>Gửi tới:</b> ${esc(m.to)}</div><div><b>Lúc:</b> ${p.hh}:${p.mm} ${p.d}/${p.m}/${p.y}</div><div><b>Lịch gửi:</b> ${esc(m.jobName)}${m.manual ? ' (gửi thử)' : ''}</div>${m.messageId ? `<div><b>Brevo ID:</b> ${esc(m.messageId)}</div>` : ''}</div><div class="b">${esc(m.body)}</div></div></body></html>`);
});

(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Thiếu MONGODB_URI');
  await mongoose.connect(process.env.MONGODB_URI);
  app.listen(process.env.PORT || 3000, () => console.log('Server chạy'));
  scheduler.start();
})().catch((e) => { console.error(e.message); process.exit(1); });
