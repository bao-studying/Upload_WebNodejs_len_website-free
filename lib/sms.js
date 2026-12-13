// Kênh SMS miễn phí: đến giờ, Zalo bot nhắn kèm link /sms-redirect. Bấm link trên điện thoại sẽ mở ứng dụng
// Tin nhắn với số và nội dung điền sẵn, người dùng chỉ cần bấm Gửi (dùng gói cước SIM của chính điện thoại).
const crypto = require('crypto');
const { SmsLink } = require('./models');
const { webUrl } = require('./notify');

const MAX_PHONES = 50;
const MAX_BODY = 1000;     // ký tự nội dung SMS tối đa
const DIRECT_MAX = 1400;   // link dài hơn mức này thì chuyển sang link mã (tin Zalo tối đa ~1800 ký tự/dòng)

// Chuẩn hóa 1 số: bỏ khoảng trắng . - ( ), "00" đầu => "+". Hợp lệ: tùy chọn +, 8 đến 15 chữ số. Sai thì trả ''
function normalizePhone(raw) {
  let s = String(raw || '').trim().replace(/[\s.\-()]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  return /^\+?\d{8,15}$/.test(s) ? s : '';
}

// Tách danh sách số (phân cách bằng , ; hoặc xuống dòng; nếu 1 mục không hợp lệ mà có khoảng trắng thì thử tách theo khoảng trắng).
// Trả { phones (đã chuẩn hóa, bỏ trùng), bad (các mục sai) }
function parsePhones(input) {
  const items = (Array.isArray(input) ? input : String(input || '').split(/[,;\n]+/)).map((x) => String(x).trim()).filter(Boolean);
  const phones = [];
  const bad = [];
  const add = (n) => { if (!phones.includes(n)) phones.push(n); };
  for (const item of items) {
    const n = normalizePhone(item);
    if (n) { add(n); continue; }
    const pieces = /\s/.test(item) ? item.split(/\s+/) : [];
    const ns = pieces.map(normalizePhone);
    if (pieces.length > 1 && ns.every(Boolean)) ns.forEach(add);
    else bad.push(item);
  }
  return { phones, bad };
}

// Địa chỉ sms: theo từng hệ điều hành. iOS: sms:/open?addresses=a,b&body=... ; Android và khác: sms:a,b?body=...
function smsUri(ios, phones, body) {
  const to = phones.join(',');
  const b = encodeURIComponent(body);
  if (!to) return ios ? `sms:&body=${b}` : `sms:?body=${b}`;
  return ios ? `sms:/open?addresses=${to}&body=${b}` : `sms:${to}?body=${b}`;
}

// Link đưa vào tin Zalo. Mặc định /sms-redirect?to=...&body=...; nội dung quá dài thì lưu tạm và dùng ?t=<mã>
async function linkFor(phones, body) {
  const base = webUrl();
  if (!base) return '';
  const direct = `${base}/sms-redirect?to=${encodeURIComponent(phones.join(','))}&body=${encodeURIComponent(body)}`;
  if (direct.length <= DIRECT_MAX) return direct;
  const token = crypto.randomBytes(16).toString('hex');
  await SmsLink.create({ token, phones, body });
  return `${base}/sms-redirect?t=${token}`;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Nhúng JSON vào thẻ <script type="application/json"> an toàn (không thể thoát khỏi thẻ)
const jsonForScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// Trang trung gian: tự mở ứng dụng Tin nhắn (iOS/Android); có nút bấm tay và nút sao chép phòng khi máy không tự mở
function redirectPage({ phones, body, title = 'Gửi SMS' }) {
  const chips = phones.length ? phones.map((p) => `<span>${esc(p)}</span>`).join('') : '<em>Chưa có số, bạn tự chọn người nhận trong ứng dụng Tin nhắn</em>';
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#F4F6FB;--card:#fff;--ink:#16203A;--mute:#5B6785;--line:#DCE3F1;--pri:#2F6BEA;--onpri:#fff;--soft:#EEF2FA}
@media(prefers-color-scheme:dark){:root{--bg:#0E1424;--card:#161E33;--ink:#E8EDFB;--mute:#9AA7C7;--line:#27314D;--pri:#6C9BFF;--onpri:#08122B;--soft:#1B2540}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px}
.c{max-width:520px;margin:0 auto;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px}
h1{font-size:20px;margin:0 0 4px}.sub{color:var(--mute);font-size:14px;margin:0 0 16px}
.k{font-size:13px;font-weight:600;color:var(--mute);margin:14px 0 6px}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips span{background:var(--soft);border:1px solid var(--line);border-radius:99px;padding:4px 12px;font-size:15px;word-break:break-all}.chips em{color:var(--mute);font-size:14px}
.body{background:var(--soft);border:1px solid var(--line);border-radius:12px;padding:12px 14px;white-space:pre-wrap;word-break:break-word}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;border-radius:12px;border:1.5px solid var(--line);background:var(--card);color:var(--ink);font:600 16px system-ui,sans-serif;text-decoration:none;margin-top:10px}
.btn.p{background:var(--pri);border-color:var(--pri);color:var(--onpri)}
.row{display:flex;gap:10px}.row .btn{margin-top:10px}
#hint{margin:14px 0 0;color:var(--mute);font-size:14px;text-align:center}
</style></head><body><main class="c">
<h1>${esc(title)}</h1><p class="sub">Bấm nút bên dưới để mở ứng dụng Tin nhắn với số và nội dung điền sẵn, rồi bấm Gửi.</p>
<div class="k">Người nhận (${phones.length})</div><div class="chips">${chips}</div>
<div class="k">Nội dung</div><div class="body">${esc(body)}</div>
<a id="open" class="btn p" href="${esc(smsUri(false, phones, body))}">Mở ứng dụng Tin nhắn</a>
<div class="row"><button type="button" class="btn" id="cpBody">Sao chép nội dung</button><button type="button" class="btn" id="cpTo">Sao chép số</button></div>
<p id="hint"></p>
</main>
<script type="application/json" id="d">${jsonForScript({ phones, body })}</script>
<script>
(function(){
var d=JSON.parse(document.getElementById('d').textContent),ua=navigator.userAgent;
var ios=/iPhone|iPad|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
var mobile=ios||/Android|Mobile/i.test(ua);
var to=d.phones.join(','),b=encodeURIComponent(d.body);
var uri=!to?(ios?'sms:&body='+b:'sms:?body='+b):ios?'sms:/open?addresses='+to+'&body='+b:'sms:'+to+'?body='+b;
var a=document.getElementById('open'),hint=document.getElementById('hint');
a.href=uri;
function copy(t,ok){function done(){hint.textContent=ok}
 if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done,fallback)}else fallback();
 function fallback(){var x=document.createElement('textarea');x.value=t;x.style.position='fixed';x.style.opacity='0';document.body.appendChild(x);x.select();try{document.execCommand('copy');done()}catch(e){hint.textContent='Không sao chép được, hãy bấm giữ vào nội dung để chép.'}x.remove()}}
document.getElementById('cpBody').onclick=function(){copy(d.body,'Đã sao chép nội dung.')};
document.getElementById('cpTo').onclick=function(){copy(to,'Đã sao chép danh sách số.')};
if(mobile){hint.textContent='Đang mở ứng dụng Tin nhắn…';setTimeout(function(){location.href=uri},350);
 setTimeout(function(){hint.textContent='Nếu Tin nhắn chưa mở, bấm nút "Mở ứng dụng Tin nhắn" ở trên.'},2500)}
else hint.textContent='Đây là máy tính: hãy mở link này trên điện thoại, hoặc sao chép số và nội dung ở trên.';
})();
</script></body></html>`;
}

function errorPage(msg) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Không mở được SMS</title></head><body style="font-family:system-ui,sans-serif;padding:24px;line-height:1.5"><p>${esc(msg)}</p></body></html>`;
}

module.exports = { MAX_PHONES, MAX_BODY, normalizePhone, parsePhones, smsUri, linkFor, redirectPage, errorPage };
