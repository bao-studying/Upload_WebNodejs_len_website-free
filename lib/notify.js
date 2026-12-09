const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (t) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${esc(t).replace(/\n/g, '<br>')}</div>`;

// Link công khai của app (Render tự cấp RENDER_EXTERNAL_URL; có thể ghi đè bằng PUBLIC_URL)
const baseUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const mailLink = (token) => (baseUrl() && token ? `${baseUrl()}/mail/${token}` : '');

// Gửi 1 mail qua Brevo (transactional API). Trả về { messageId }
async function sendMail(to, subject, text) {
  const { BREVO_API_KEY, BREVO_SENDER_NAME } = process.env;
  const senderEmail = (process.env.BREVO_SENDER_EMAIL || '').trim().replace(/^["']|["']$/g, '');
  if (!BREVO_API_KEY || !senderEmail) throw new Error('Thiếu BREVO_API_KEY hoặc BREVO_SENDER_EMAIL');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) throw new Error(`BREVO_SENDER_EMAIL không phải email hợp lệ: "${senderEmail}"`);
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      sender: { email: senderEmail, name: BREVO_SENDER_NAME || 'Auto Mail' },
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
async function zaloReport(text) {
  const { ZALO_BOT_TOKEN, ZALO_CHAT_ID } = process.env;
  if (!ZALO_BOT_TOKEN || !ZALO_CHAT_ID) return console.warn('[zalo] chưa cấu hình token/chat id');
  const base = process.env.ZALO_API_BASE || 'https://bot-api.zaloplatforms.com';
  try {
    const r = await fetch(`${base}/bot${ZALO_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ chat_id: ZALO_CHAT_ID, text: text.slice(0, 2000) }),
    });
    if (!r.ok) console.error('[zalo] lỗi', r.status, (await r.text()).slice(0, 200));
  } catch (e) {
    console.error('[zalo] lỗi', e.message);
  }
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

module.exports = { sendMail, zaloReport, zaloChats, mailLink };
