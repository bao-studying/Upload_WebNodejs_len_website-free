const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (t) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${esc(t).replace(/\n/g, '<br>')}</div>`;

// Gửi 1 mail qua Brevo (transactional API)
async function sendMail(to, subject, text) {
  const { BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME } = process.env;
  if (!BREVO_API_KEY || !BREVO_SENDER_EMAIL) throw new Error('Thiếu BREVO_API_KEY hoặc BREVO_SENDER_EMAIL');
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      sender: { email: BREVO_SENDER_EMAIL, name: BREVO_SENDER_NAME || 'Auto Mail' },
      to: [{ email: to }],
      subject,
      htmlContent: toHtml(text),
      textContent: text,
    }),
  });
  if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 200)}`);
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

module.exports = { sendMail, zaloReport };
