require('dotenv').config();
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { Job, Log } = require('./lib/models');
const { render } = require('./lib/template');
const { zaloChats } = require('./lib/notify');
const scheduler = require('./lib/scheduler');

const app = express();
app.use(express.json({ limit: '200kb' }));

// Render dùng endpoint này để kiểm tra sống; cũng dùng cho UptimeRobot giữ server không ngủ
app.get('/health', (_, res) => res.json({ ok: true }));

// Đăng nhập Basic Auth cho toàn bộ trang quản trị
const safeEq = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
app.use((req, res, next) => {
  const [u, ...rest] = Buffer.from((req.headers.authorization || '').split(' ')[1] || '', 'base64').toString().split(':');
  if (safeEq(u, process.env.ADMIN_USER || 'admin') && safeEq(rest.join(':'), process.env.ADMIN_PASSWORD)) return next();
  res.set('WWW-Authenticate', 'Basic realm="Auto Mail"').status(401).send('Cần đăng nhập');
});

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

(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Thiếu MONGODB_URI');
  if (!process.env.ADMIN_PASSWORD) throw new Error('Thiếu ADMIN_PASSWORD');
  await mongoose.connect(process.env.MONGODB_URI);
  app.listen(process.env.PORT || 3000, () => console.log('Server chạy'));
  scheduler.start();
})().catch((e) => { console.error(e.message); process.exit(1); });
