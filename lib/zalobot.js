// Bot Zalo nhận lệnh: "?" = lịch gửi tiếp theo, "!" = thông tin + link web
// Lấy tin nhắn bằng getUpdates (chỉ chạy khi đã đặt ZALO_CHAT_ID; chỉ trả lời đúng cuộc trò chuyện đó)
const { Job, Log, ZaloSeen } = require('./models');
const { parts } = require('./template');
const { zaloReport } = require('./notify');

const TZ = () => process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
const WEEK = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const webUrl = () => String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');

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

async function nextText() {
  const jobs = await Job.find({ active: true });
  const next = nextRuns(jobs);
  if (!next.length) return 'Chưa có lịch gửi nào đang bật.';
  return next.map(({ job, when }) =>
    `Lịch gửi tiếp theo: ${job.name}\nThời gian: ${when}\nTiêu đề: ${job.subject}\nGửi tới (${job.recipients.length}):\n${job.recipients.map((e) => `• ${e}`).join('\n')}`
  ).join('\n\n');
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
  return `Auto Mail là bot tự động gửi email theo lịch hẹn và báo kết quả gửi về Zalo này.\nLiên hệ: ${CONTACT()}\n` + (url ? `Link web quản lý lịch gửi: ${url}` : 'Link web: chưa cài PUBLIC_URL');
}

async function listText() {
  const jobs = await Job.find({ active: true }).sort({ time: 1 });
  if (!jobs.length) return 'Chưa có lịch gửi nào đang bật.';
  const D = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return `Lịch đang bật (${jobs.length}):\n` + jobs.map((j) => {
    const when = (j.monthDays || []).length ? `ngày ${j.monthDays.join(', ')} hằng tháng` : j.days.length === 7 ? 'mỗi ngày' : [...j.days].sort().map((d) => D[d]).join(' ');
    return `• ${j.name}: ${j.time}, ${when} (${j.recipients.length} email)`;
  }).join('\n');
}

async function recentText() {
  const logs = await Log.find().sort({ createdAt: -1 }).limit(5);
  if (!logs.length) return 'Chưa có lần gửi nào.';
  return 'Các lần gửi gần đây:\n' + logs.map((l) => {
    const p = parts(l.createdAt, TZ());
    return `${l.status === 'ok' ? '✅' : '❌'} ${l.jobName} lúc ${p.hh}:${p.mm} ${p.d}/${p.m}: ${l.sent} thành công${l.failed ? `, ${l.failed} lỗi` : ''}`;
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

const LOG = (...a) => console.log('[zalobot]', ...a);
async function poll(waitSec = 2) {
  const { ZALO_BOT_TOKEN, ZALO_CHAT_ID } = process.env;
  if (!ZALO_BOT_TOKEN || !ZALO_CHAT_ID) return LOG('bỏ qua: thiếu ZALO_BOT_TOKEN hoặc ZALO_CHAT_ID');
  const base = process.env.ZALO_API_BASE || 'https://bot-api.zaloplatforms.com';
  for (let i = 0; i < 5; i++) {
    let j, raw;
    try {
      const r = await fetch(`${base}/bot${ZALO_BOT_TOKEN}/getUpdates`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timeout: String(waitSec) }), signal: AbortSignal.timeout((waitSec + 10) * 1000) });
      raw = (await r.text()).replace(ZALO_BOT_TOKEN, '***');
      try { j = JSON.parse(raw); } catch { j = null; }
      if (j && j.error_code === 408) return; // không có tin mới
      if (!j || j.ok === false || !j.result) { LOG('getUpdates', r.status, raw.slice(0, 200)); return; }
    } catch (e) { return LOG('getUpdates lỗi:', e.message); }
    const list = [].concat(j.result).filter((u) => u && u.message);
    LOG('nhận', list.map((u) => `${u.event_name || '?'} chat=${u.message.chat?.id} id=${u.message.message_id} text=${JSON.stringify(String(u.message.text || '').slice(0, 20))}`).join(' | ') || raw.slice(0, 200));
    if (!list.length) return;
    let fresh = 0;
    for (const u of list) {
      const m = u.message;
      if (String(m.chat?.id) !== String(ZALO_CHAT_ID)) { LOG('bỏ qua: khác chat id', m.chat?.id, '(đang đặt', ZALO_CHAT_ID + ')'); continue; }
      if (m.from?.is_bot) continue;
      const id = String(m.message_id || `${m.chat.id}:${m.date}`);
      if (!(await ZaloSeen.create({ _id: id }).then(() => true, () => false))) { LOG('tin đã xử lý trước đó', id); continue; }
      fresh++;
      const reply = await answer(m.text || '').catch((e) => `Lỗi: ${e.message}`);
      LOG('trả lời', JSON.stringify(m.text), reply ? 'có' : 'không phải lệnh');
      if (reply) await zaloReport(reply, { foot: false });
    }
    if (!fresh) return; // chỉ thấy tin cũ lặp lại thì dừng, không gọi tiếp
  }
}

module.exports = { poll, nextRuns };
