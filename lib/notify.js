const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (t) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${esc(t).replace(/\n/g, '<br>')}</div>`;

const apiKeyOf = () => (process.env.BREVO_API_KEY || '').trim().replace(/^["']|["']$/g, '').trim();
const senderEmailOf = () => (process.env.BREVO_SENDER_EMAIL || '').trim().replace(/^["']|["']$/g, '');

// Link xem đúng mail đã gửi trong Brevo (Transactional > Logs > bản xem trước). Cần đăng nhập Brevo
const mailLink = (uuid) => (uuid ? `https://app.brevo.com/transactional/email/preview/uuid/${uuid}` : '');

// Brevo chỉ cho phép xem mail qua uuid, mà sendMail chỉ trả messageId => tra uuid theo messageId.
// Log của Brevo có thể chậm vài giây sau khi gửi nên thử lại vài lần; không tìm thấy thì trả '' (không làm hỏng luồng gửi)
async function brevoUuid(messageId) {
  const BREVO_API_KEY = apiKeyOf();
  if (!BREVO_API_KEY || !messageId) return '';
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2000));
    try {
      const r = await fetch(`https://api.brevo.com/v3/smtp/emails?messageId=${encodeURIComponent(messageId)}&limit=1`, {
        headers: { 'api-key': BREVO_API_KEY, accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) continue;
      const uuid = (await r.json()).transactionalEmails?.[0]?.uuid;
      if (uuid) return uuid;
    } catch { /* thử lại */ }
  }
  return '';
}

// Gửi 1 mail qua Brevo (transactional API). Trả về { messageId }
// senderName: tên người gửi riêng của lịch; trống thì dùng BREVO_SENDER_NAME rồi 'Auto Mail'
const senderNameOf = (custom) => String(custom || '').trim() || process.env.BREVO_SENDER_NAME || 'Auto Mail';

async function sendMail(to, subject, text, senderName) {
  const BREVO_API_KEY = apiKeyOf();
  const senderEmail = senderEmailOf();
  if (!BREVO_API_KEY || !senderEmail) throw new Error('Thiếu BREVO_API_KEY hoặc BREVO_SENDER_EMAIL');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) throw new Error(`BREVO_SENDER_EMAIL không phải email hợp lệ: "${senderEmail}"`);
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      sender: { email: senderEmail, name: senderNameOf(senderName) },
      to: [{ email: to }],
      subject,
      htmlContent: toHtml(text),
      textContent: text,
    }),
  });
  const raw = await r.text();
  if (!r.ok) throw new Error(`Brevo ${r.status}: ${raw.slice(0, 200)}`);
  let messageId = '';
  try { messageId = JSON.parse(raw).messageId || ''; } catch { /* Brevo luôn trả JSON, bỏ qua nếu lạ */ }
  return { messageId };
}

// Báo cáo qua Zalo bot (không làm hỏng luồng chính nếu lỗi)
const webUrl = () => String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
async function zaloReport(text, opt = {}) {
  if (opt.foot !== false) text = String(text) + '\n\nSoạn ? để biết thêm thông tin' + (webUrl() ? '\nXem web: ' + webUrl() : '');
  const { ZALO_BOT_TOKEN, ZALO_CHAT_ID } = process.env;
  if (!ZALO_BOT_TOKEN) { console.warn('[zalo] chưa cấu hình token'); return { ok: false, error: 'Chưa cấu hình ZALO_BOT_TOKEN' }; }
  // Người nhận: chủ (ZALO_CHAT_ID) + mọi người đã kết nối qua mã trên web; opt.to = chỉ trả lời 1 người
  let targets = [];
  if (opt.to) targets = [String(opt.to)];
  else {
    const subs = await require('./models').Subscriber.find().catch(() => []);
    targets = [...new Set([ZALO_CHAT_ID, ...subs.map((s) => s._id)].filter(Boolean).map(String))];
  }
  if (!targets.length) { console.warn('[zalo] chưa có ai nhận báo cáo'); return { ok: false, error: 'Chưa có ZALO_CHAT_ID hay người nào kết nối để nhận tin' }; }
  const base = process.env.ZALO_API_BASE || 'https://bot-api.zaloplatforms.com';
  // Zalo giới hạn ~2000 ký tự/tin: tin dài thì tách theo dòng thành nhiều tin, không cắt cụt
  // Dòng thụt đầu dòng (chi tiết của 1 người) luôn đi cùng dòng phía trên, không bị tách sang tin khác
  const blocks = [];
  for (const line of String(text).split('\n')) {
    if (/^\s/.test(line) && blocks.length) blocks[blocks.length - 1] += '\n' + line; else blocks.push(line);
  }
  const chunks = [];
  let cur = '';
  for (const b of blocks) {
    const piece = b.slice(0, 1800);
    if (cur && (cur + '\n' + piece).length > 1800) { chunks.push(cur); cur = piece; } else cur = cur ? cur + '\n' + piece : piece;
  }
  if (cur) chunks.push(cur);
  // Trả { ok, error }: các nơi chỉ báo cáo bỏ qua kết quả; nhắc SMS cần biết tin có tới Zalo không (ok = ít nhất 1 người nhận đủ tin)
  let delivered = 0;
  let error = '';
  for (const chat of targets) {
    let good = true;
    try {
      for (const [i, part] of chunks.entries()) {
        const r = await fetch(`${base}/bot${ZALO_BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({ chat_id: chat, text: chunks.length > 1 ? `(${i + 1}/${chunks.length})\n${part}` : part }),
        });
        if (!r.ok) { good = false; error = `Zalo ${r.status}`; console.error('[zalo] lỗi', chat, r.status, (await r.text()).slice(0, 200)); }
      }
    } catch (e) {
      good = false;
      error = e.message;
      console.error('[zalo] lỗi', chat, e.message);
    }
    if (good) delivered++;
  }
  return delivered ? { ok: true, error: '' } : { ok: false, error: error || 'Zalo lỗi' };
}

// Tra cứu chat id: người/nhóm đã nhắn cho bot (gọi getUpdates bằng token trên server)
async function zaloChats() {
  const { ZALO_BOT_TOKEN } = process.env;
  if (!ZALO_BOT_TOKEN) throw new Error('Chưa đặt ZALO_BOT_TOKEN');
  const base = process.env.ZALO_API_BASE || 'https://bot-api.zaloplatforms.com';
  const url = `${base}/bot${ZALO_BOT_TOKEN}/getUpdates`;
  let r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timeout: 1 }), signal: AbortSignal.timeout(20000) });
  const raw = (await r.text()).replace(ZALO_BOT_TOKEN, '***');
  if (!r.ok) throw new Error(`Zalo ${r.status}: ${raw.slice(0, 200)}`);
  let j; try { j = JSON.parse(raw); } catch { throw new Error('Zalo trả về dữ liệu lạ: ' + raw.slice(0, 200)); }
  const list = [].concat(j.result || []);
  const chats = new Map();
  for (const u of list) {
    const m = u.message || u;
    if (m.chat && m.chat.id != null) {
      chats.set(String(m.chat.id), { chat_id: String(m.chat.id), type: m.chat.chat_type || m.chat.type, name: m.from?.display_name || m.from?.name || m.chat.title, last_text: m.text });
    }
  }
  return chats.size
    ? { chats: [...chats.values()] }
    : { chats: [], note: 'Chưa thấy tin nào. Hãy nhắn "hi" cho bot (hoặc nhắn trong nhóm có bot) rồi tải lại trang này.', raw: raw.slice(0, 500) };
}

module.exports = { webUrl, sendMail, zaloReport, zaloChats, mailLink, brevoUuid, senderEmailOf, senderNameOf };
