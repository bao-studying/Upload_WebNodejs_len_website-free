// Bot Zalo nhận lệnh: "?" = lịch gửi tiếp theo, "!" = thông tin + link web
// Lấy tin nhắn bằng getUpdates (chỉ chạy khi đã đặt ZALO_CHAT_ID; chỉ trả lời đúng cuộc trò chuyện đó)
const { Job, Log, ZaloSeen, Subscriber, Pairing } = require('./models');
const { parts } = require('./template');
const { zaloReport, webUrl } = require('./notify');

const TZ = () => process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
const WEEK = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

// Lần gửi gần nhất sắp tới của mọi lịch đang bật (trong 62 ngày tới)
function nextRuns(jobs, now = new Date()) {
  const p0 = parts(now, TZ());
  const nowMin = Number(p0.hh) * 60 + Number(p0.mm);
  const found = [];
  for (const job of jobs) {
    const [h, m] = String(job.time || '0:0').split(':').map(Number);
    const jm = h * 60 + (m || 0);
    for (let off = 0; off <= 62; off++) {
      const p = parts(new Date(now.getTime() + off * 864e5), TZ());
      if (off === 0 && jm <= nowMin) continue;
      if (job.days.includes(p.wd) || (job.monthDays || []).includes(Number(p.d))) {
        found.push({ job, key: `${p.y}${p.m}${p.d}${String(jm).padStart(4, '0')}`, when: `${String(h).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}, ${WEEK[p.wd]} ${p.d}/${p.m}/${p.y}` });
        break;
      }
    }
  }
  found.sort((a, b) => a.key.localeCompare(b.key));
  return found.filter((f) => f.key === found[0]?.key);
}

// Kênh của lịch: email | sms | both (lịch cũ chưa có trường này = email)
const chan = (j) => (['sms', 'both'].includes(j.channel) ? j.channel : 'email');
const CHAN_NAME = { email: 'Email', sms: 'SMS (nhắc qua Zalo)', both: 'Email + SMS' };

async function nextText() {
  const jobs = await Job.find({ active: true });
  const next = nextRuns(jobs);
  if (!next.length) return 'Chưa có lịch gửi nào đang bật.';
  return next.map(({ job, when }) => {
    const ch = chan(job);
    const lines = [`Lịch gửi tiếp theo: ${job.name}`, `Thời gian: ${when}`, `Kênh: ${CHAN_NAME[ch]}`];
    if (ch !== 'sms') lines.push(`Tiêu đề: ${job.subject}`, `Gửi email tới (${job.recipients.length}):`, ...job.recipients.map((e) => `• ${e}`));
    if (ch !== 'email') { const ph = job.phones || []; lines.push(`Nhắc gửi SMS tới (${ph.length}):`, ...ph.map((n) => `• ${n}`)); }
    return lines.join('\n');
  }).join('\n\n');
}

const CONTACT = () => process.env.CONTACT_EMAIL || 'giabaonhe123@gmail.com';
const noAccent = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

function menuText() {
  return [
    'Bạn cần biết thông tin nào?',
    'Soạn ! để biết đây là bot gì, dùng để làm gì, liên hệ và link web',
    'Soạn next để biết lịch gửi tiếp theo',
    'Soạn lich để xem tất cả lịch đang bật',
    'Soạn gan nhat để xem kết quả các lần gửi gần đây',
  ].join('\n');
}

function infoText() {
  const url = webUrl();
  return `Auto Mail là bot tự động gửi email theo lịch hẹn, nhắc gửi SMS (kèm link mở Tin nhắn) và báo kết quả về Zalo này.\nLiên hệ: ${CONTACT()}\n` + (url ? `Link web quản lý lịch gửi: ${url}` : 'Link web: chưa cài PUBLIC_URL');
}

async function listText() {
  const jobs = await Job.find({ active: true }).sort({ time: 1 });
  if (!jobs.length) return 'Chưa có lịch gửi nào đang bật.';
  const D = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return `Lịch đang bật (${jobs.length}):\n` + jobs.map((j) => {
    const when = (j.monthDays || []).length ? `ngày ${j.monthDays.join(', ')} hằng tháng` : j.days.length === 7 ? 'mỗi ngày' : [...j.days].sort().map((d) => D[d]).join(' ');
    const ch = chan(j);
    const who = [ch !== 'sms' && `${j.recipients.length} email`, ch !== 'email' && `${(j.phones || []).length} SMS`].filter(Boolean).join(', ');
    return `• ${j.name}: ${j.time}, ${when} (${who})`;
  }).join('\n');
}

async function recentText() {
  const logs = await Log.find().sort({ createdAt: -1 }).limit(5);
  if (!logs.length) return 'Chưa có lần gửi nào.';
  return 'Các lần gửi gần đây:\n' + logs.map((l) => {
    const p = parts(l.createdAt, TZ());
    const sms = l.channel === 'sms';
    return `${l.status === 'ok' ? '✅' : '❌'} ${l.jobName}${sms ? ' (SMS)' : ''} lúc ${p.hh}:${p.mm} ${p.d}/${p.m}: ${sms ? (l.status === 'ok' ? `đã nhắc ${l.sent} số` : 'nhắc lỗi') : `${l.sent} thành công${l.failed ? `, ${l.failed} lỗi` : ''}`}`;
  }).join('\n');
}

async function answer(text) {
  const t = noAccent(text);
  if (t === '?') return menuText();
  if (t === '!') return infoText();
  if (t === 'next') return nextText();
  if (t === 'lich') return listText();
  if (t === 'gan nhat') return recentText();
  return null;
}

// Xử lý tin của 1 cuộc trò chuyện: kết nối bằng mã, ngắt kết nối, hoặc lệnh thông tin
async function handle(chat, name, text) {
  const t = noAccent(text).replace(/^\//, '');
  const pair = t.match(/^(?:ket ?noi|connect)\s+([a-z0-9]{4,10})$/);
  if (pair) {
    const ok = await Pairing.findOneAndDelete({ _id: pair[1].toUpperCase() });
    if (!ok) return 'Mã không đúng hoặc đã hết hạn. Hãy tạo mã mới trên web (Cài đặt > Kết nối Zalo) rồi nhắn lại.';
    await Subscriber.updateOne({ _id: chat }, { $set: { name: name || '' } }, { upsert: true });
    return 'Đã kết nối! Từ giờ bạn sẽ nhận báo cáo gửi mail qua Zalo này.\nSoạn ? để xem các lệnh, soạn huy để ngắt kết nối.';
  }
  const owner = String(process.env.ZALO_CHAT_ID || '') === chat;
  const sub = owner || (await Subscriber.exists({ _id: chat }));
  if (!sub) return 'Để nhận báo cáo, hãy mở web, vào Cài đặt > Kết nối Zalo, bấm "Tạo mã kết nối" rồi nhắn cho bot: ketnoi MÃ';
  if (t === 'huy' || t === 'ngat ket noi') {
    if (owner) return 'Bạn là chủ bot (ZALO_CHAT_ID) nên không ngắt kết nối bằng lệnh này được.';
    await Subscriber.deleteOne({ _id: chat });
    return 'Đã ngắt kết nối. Bạn sẽ không nhận báo cáo nữa.';
  }
  return answer(text);
}

const LOG = (...a) => console.log('[zalobot]', ...a);
// Xử lý 1 update (dùng chung cho getUpdates và webhook). Trả về true nếu là tin mới
async function processUpdate(u) {
  if (!u) return false;
  const m = u && u.message;
  if (!m || !m.chat || m.from?.is_bot) return false;
  const id = String(m.message_id || `${m.chat.id}:${m.date}`);
  if (!(await ZaloSeen.create({ _id: id }).then(() => true, () => false))) { LOG('tin đã xử lý trước đó', id); return false; }
  const reply = await handle(String(m.chat.id), m.from?.display_name || m.from?.name || '', m.text || '').catch((e) => `Lỗi: ${e.message}`);
  LOG('trả lời', JSON.stringify(String(m.text || '').slice(0, 20)), reply ? 'có' : 'không phải lệnh');
  if (reply) await zaloReport(reply, { foot: false, to: m.chat.id });
  return true;
}

// Webhook: Zalo đẩy tin về server (thay cho getUpdates). Secret tự sinh từ token, không phải đặt tay
const webhookSecret = () => require('crypto').createHash('sha256').update('zalo-webhook:' + (process.env.ZALO_BOT_TOKEN || '')).digest('hex');
const zApi = async (method, body = {}) => {
  const base = process.env.ZALO_API_BASE || 'https://bot-api.zaloplatforms.com';
  const r = await fetch(`${base}/bot${process.env.ZALO_BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  return r.json().catch(() => ({}));
};
// Khi server khởi động: ZALO_WEBHOOK=1 thì đăng ký webhook, ngược lại gỡ webhook (nếu có) để getUpdates trên GitHub Actions dùng lại được
async function syncWebhook() {
  if (!process.env.ZALO_BOT_TOKEN) return;
  const want = process.env.ZALO_WEBHOOK === '1';
  const info = await zApi('getWebhookInfo');
  const cur = info?.result?.url || '';
  if (want) {
    const url = webUrl();
    if (!url) return LOG('webhook: thiếu PUBLIC_URL/RENDER_EXTERNAL_URL nên chưa đăng ký');
    const target = url + '/zalo/webhook';
    if (cur === target) return LOG('webhook đã đăng ký:', target);
    const r = await zApi('setWebhook', { url: target, secret_token: webhookSecret() });
    LOG('đăng ký webhook', target, JSON.stringify(r).slice(0, 400));
  } else if (cur) {
    const r = await zApi('deleteWebhook');
    LOG('đã gỡ webhook', r.ok ? 'OK' : JSON.stringify(r).slice(0, 300));
  }
}

let webhookSeenAt = 0;
async function poll(waitSec = 2) {
  const { ZALO_BOT_TOKEN } = process.env;
  if (!ZALO_BOT_TOKEN) return LOG('bỏ qua: thiếu ZALO_BOT_TOKEN');
  if (process.env.ZALO_WEBHOOK === '1' || Date.now() - webhookSeenAt < 600000) return; // đang dùng webhook, không đọc getUpdates
  const base = process.env.ZALO_API_BASE || 'https://bot-api.zaloplatforms.com';
  for (let i = 0; i < 5; i++) {
    let j, raw;
    try {
      const r = await fetch(`${base}/bot${ZALO_BOT_TOKEN}/getUpdates`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timeout: String(waitSec) }), signal: AbortSignal.timeout((waitSec + 10) * 1000) });
      raw = (await r.text()).replace(ZALO_BOT_TOKEN, '***');
      try { j = JSON.parse(raw); } catch { j = null; }
      if (j && j.error_code === 408) return; // không có tin mới
      if (j && /webhook/i.test(j.description || '')) { webhookSeenAt = Date.now(); LOG('Zalo đang dùng webhook, tạm không đọc getUpdates (10 phút)'); return; }
      if (!j || j.ok === false || !j.result) { LOG('getUpdates', r.status, raw.slice(0, 200)); return; }
    } catch (e) { return LOG('getUpdates lỗi:', e.message); }
    const list = [].concat(j.result).filter((u) => u && u.message);
    LOG('nhận', list.map((u) => `${u.event_name || '?'} chat=${u.message.chat?.id} id=${u.message.message_id} text=${JSON.stringify(String(u.message.text || '').slice(0, 20))}`).join(' | ') || raw.slice(0, 200));
    if (!list.length) return;
    let fresh = 0;
    for (const u of list) if (await processUpdate(u)) fresh++;
    if (!fresh) return; // chỉ thấy tin cũ lặp lại thì dừng, không gọi tiếp
  }
}

async function webhookStatus() {
  if (!process.env.ZALO_BOT_TOKEN) throw new Error('Chưa đặt ZALO_BOT_TOKEN');
  const info = await zApi('getWebhookInfo');
  const expected = webUrl() ? webUrl() + '/zalo/webhook' : '';
  return { mode: process.env.ZALO_WEBHOOK === '1' ? 'webhook' : 'getUpdates', registered: info?.result?.url || '', expected, dung: !!expected && info?.result?.url === expected, zalo: info };
}
module.exports = { answer, webhookStatus, poll, nextRuns, processUpdate, syncWebhook, webhookSecret };
