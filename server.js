require('dotenv').config();
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { Job, Log, Contact, Subscriber, Pairing, SmsLink } = require('./lib/models');
const { render } = require('./lib/template');
const { zaloChats, webUrl } = require('./lib/notify');
const scheduler = require('./lib/scheduler');
const sms = require('./lib/sms');

const app = express();
app.use(express.json({ limit: '200kb' }));

// Render dùng endpoint này để kiểm tra sống; cũng dùng cho UptimeRobot giữ server không ngủ
app.get('/health', (_, res) => res.json({ ok: true }));

// Webhook Zalo: Zalo đẩy tin nhắn về đây (chỉ dùng khi ZALO_WEBHOOK=1)
app.post('/zalo/webhook', (req, res) => {
  const zb = require('./lib/zalobot');
  if (!process.env.ZALO_BOT_TOKEN || req.get('X-Bot-Api-Secret-Token') !== zb.webhookSecret()) { console.warn('[zalobot] webhook bị từ chối: sai mã bí mật', Object.keys(req.headers).filter((h) => /secret|bot/i.test(h))); return res.sendStatus(401); }
  const b = req.body || {};
  // Zalo có thể bọc trong {result:{...}} hoặc gửi thẳng {event_name, message}
  const u = (b.result && typeof b.result === 'object' ? b.result : null) || (b.message ? b : null);
  console.log('[zalobot] webhook nhận', u ? u.event_name : null, u && u.message ? JSON.stringify(String(u.message.text || '').slice(0, 20)) : null, u ? '' : 'body lạ: ' + JSON.stringify(b).slice(0, 500));
  res.json({ ok: true }); // trả lời ngay cho Zalo, xử lý sau
  zb.processUpdate(u).catch((e) => console.error('[zalobot]', e.message));
});
// Kiểm tra nhanh trạng thái webhook: mở /zalo/webhook-status trên trình duyệt
app.get('/zalo/webhook-status', (req, res) => require('./lib/zalobot').webhookStatus().then((r) => res.json(r), (e) => res.status(500).json({ error: e.message })));
app.use(express.static(path.join(__dirname, 'public')));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function clean(b) {
  const recipients = (Array.isArray(b.recipients) ? b.recipients : String(b.recipients || '').split(/[,;\s]+/)).map((s) => s.trim()).filter(Boolean);
  const days = [...new Set((b.days || []).map(Number))].filter((d) => d >= 0 && d <= 6);
  const monthDays = [...new Set((b.monthDays || []).map(Number))].filter((d) => d >= 1 && d <= 31).sort((x, y) => x - y);
  const bad = recipients.find((e) => !EMAIL.test(e));
  // Kênh gửi: email | sms (nhắc qua Zalo) | both. Không gửi lên thì coi như email (lịch cũ)
  const channel = ['email', 'sms', 'both'].includes(b.channel) ? b.channel : 'email';
  const { phones, bad: badPhones } = sms.parsePhones(b.phones);
  if (!String(b.name || '').trim()) throw new Error('Nhập tên lịch gửi');
  if (bad) throw new Error(`Email không hợp lệ: ${bad}`);
  if (badPhones.length) throw new Error(`Số điện thoại không hợp lệ: ${badPhones[0]}`);
  if (phones.length > sms.MAX_PHONES) throw new Error(`Tối đa ${sms.MAX_PHONES} số điện thoại cho mỗi lịch`);
  if (channel !== 'sms' && !recipients.length) throw new Error('Nhập ít nhất 1 email nhận');
  if (channel !== 'email' && !phones.length) throw new Error('Nhập ít nhất 1 số điện thoại nhận SMS');
  if (!days.length && !monthDays.length) throw new Error('Chọn ít nhất 1 ngày gửi');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '')) throw new Error('Giờ gửi không hợp lệ');
  if (!String(b.content || '').trim()) throw new Error('Nhập nội dung');
  if (channel !== 'sms' && !String(b.subject || '').trim()) throw new Error('Nhập tiêu đề email');
  if (channel !== 'email' && String(b.content).length > sms.MAX_BODY) throw new Error(`Nội dung SMS tối đa ${sms.MAX_BODY} ký tự`);
  // Tên người gửi: bỏ ký tự có thể làm hỏng header From, tối đa 60 ký tự
  const senderName = String(b.senderName || '').replace(/[<>"\r\n]/g, '').trim().slice(0, 60);
  return { name: b.name.trim(), channel, recipients, phones, senderName, days, monthDays, time: b.time, subject: String(b.subject || ''), content: b.content, active: b.active !== false };
}
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: e.message }); }
};
const found = (doc) => { if (!doc) throw new Error('Không tìm thấy lịch gửi'); return doc; };

app.get('/api/jobs', wrap(() => Job.find().sort({ createdAt: -1 })));
app.post('/api/jobs', wrap(async (req) => Job.create(clean(req.body))));
app.put('/api/jobs/:id', wrap(async (req) => found(await Job.findByIdAndUpdate(req.params.id, clean(req.body), { new: true }))));
app.delete('/api/jobs/:id', wrap(async (req) => {
  await Job.findByIdAndDelete(req.params.id);
  return { ok: true };
}));

// Email mẫu (danh sách người nhận hay dùng)
const cleanContact = (b = {}) => {
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Email không hợp lệ');
  return { email, label: String(b.label || '').trim().slice(0, 60), active: b.active !== false };
};
const dupMsg = (e) => { throw e.code === 11000 ? new Error('Email này đã có trong danh sách') : e; };
app.get('/api/contacts', wrap(() => Contact.find().sort({ createdAt: 1 })));
app.post('/api/contacts', wrap(async (req) => Contact.create(cleanContact(req.body)).catch(dupMsg)));
app.put('/api/contacts/:id', wrap(async (req) => {
  const d = await Contact.findByIdAndUpdate(req.params.id, cleanContact(req.body), { new: true }).catch(dupMsg);
  if (!d) throw new Error('Không tìm thấy email');
  return d;
}));
app.delete('/api/contacts/:id', wrap(async (req) => { await Contact.findByIdAndDelete(req.params.id); return { ok: true }; }));
// Trang trung gian mở ứng dụng Tin nhắn (link nằm trong tin Zalo nhắc SMS).
// 3 kiểu: ?to=số1,số2&body=nội dung | ?t=<mã> (nội dung dài, lưu tạm) | ?job=<id lịch> (mở thử từ trang quản trị)
app.get('/sms-redirect', async (req, res) => {
  res.set({
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  });
  const q = (k) => (typeof req.query[k] === 'string' ? req.query[k] : '');
  const fail = (code, msg) => res.status(code).type('html').send(sms.errorPage(msg));
  try {
    let phones;
    let body;
    let title = 'Gửi SMS';
    if (q('t')) {
      const d = /^[a-f0-9]{32}$/.test(q('t')) ? await SmsLink.findOne({ token: q('t') }) : null;
      if (!d) return fail(404, 'Link SMS này đã hết hạn hoặc không tồn tại.');
      phones = d.phones;
      body = d.body;
    } else if (q('job')) {
      const j = await Job.findById(q('job')).catch(() => null);
      if (!j || (j.channel || 'email') === 'email') return fail(404, 'Không tìm thấy lịch SMS này.');
      phones = j.phones || [];
      body = render(j.content, process.env.TZ_NAME || 'Asia/Ho_Chi_Minh').trim();
      title = `Mở thử SMS: ${j.name}`;
    } else {
      const parsed = sms.parsePhones(q('to'));
      if (parsed.bad.length) return fail(400, `Số điện thoại không hợp lệ: ${parsed.bad[0]}`);
      phones = parsed.phones;
      body = q('body');
    }
    if (phones.length > sms.MAX_PHONES) return fail(400, `Tối đa ${sms.MAX_PHONES} số điện thoại.`);
    if (!String(body || '').trim()) return fail(400, 'Thiếu nội dung tin nhắn.');
    if (body.length > sms.MAX_BODY) return fail(400, `Nội dung quá dài (tối đa ${sms.MAX_BODY} ký tự).`);
    res.type('html').send(sms.redirectPage({ phones, body, title }));
  } catch (e) {
    console.error('[sms-redirect]', e.message);
    fail(500, 'Có lỗi khi mở trang SMS, thử lại sau.');
  }
});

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
// Kết nối Zalo: tạo mã trên web, người dùng nhắn "ketnoi MÃ" cho bot
app.post('/api/zalo/pair', wrap(async () => {
  if (!process.env.ZALO_BOT_TOKEN) throw new Error('Server chưa cấu hình ZALO_BOT_TOKEN');
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const code = Array.from({ length: 6 }, () => A[Math.floor(Math.random() * A.length)]).join('');
  await Pairing.create({ _id: code });
  return { code, minutes: 10, botLink: process.env.ZALO_BOT_LINK || '' };
}));
app.get('/api/zalo/subscribers', wrap(async () => ({
  owner: !!process.env.ZALO_CHAT_ID,
  botLink: process.env.ZALO_BOT_LINK || '',
  list: (await Subscriber.find().sort({ at: 1 })).map((s) => ({ id: s._id, name: s.name, at: s.at })),
})));
app.delete('/api/zalo/subscribers/:id', wrap(async (req) => { await Subscriber.deleteOne({ _id: req.params.id }); return { ok: true }; }));
app.get('/api/logs', wrap((req) => Log.find().sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 30, 500))));
// Trạng thái cấu hình (không lộ khóa bí mật)
app.get('/api/status', wrap(() => ({
  brevo: !!(process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL),
  zaloToken: !!process.env.ZALO_BOT_TOKEN,
  zaloChat: !!process.env.ZALO_CHAT_ID,
  publicUrl: !!webUrl(), // có địa chỉ web thì mới tạo được link SMS
  tz: process.env.TZ_NAME || 'Asia/Ho_Chi_Minh',
  version: require('./package.json').version,
})));


(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Thiếu MONGODB_URI');
  await mongoose.connect(process.env.MONGODB_URI);
  app.listen(process.env.PORT || 3000, () => console.log('Server chạy'));
  scheduler.start();
  require('./lib/zalobot').syncWebhook().catch((e) => console.error('[zalobot] webhook:', e.message));
})().catch((e) => { console.error(e.message); process.exit(1); });
