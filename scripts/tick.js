// Chạy scheduler ngoài Render: dùng cho GitHub Actions (xem .github/workflows/tick.yml).
// Kết nối MongoDB, chạy tick() ngay rồi lặp mỗi 30 giây trong TICK_SECONDS giây (mặc định 270), sau đó thoát.
// Vẫn an toàn nếu server Render cũng đang chạy: mỗi lượt gửi được "giành" bằng findOneAndUpdate nên không gửi trùng.
require('dotenv').config();
const mongoose = require('mongoose');
const { tick } = require('../lib/scheduler');
const zalobot = require('../lib/zalobot');

const SECONDS = Math.max(0, Number(process.env.TICK_SECONDS || 270));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (!process.env.MONGODB_URI) {
    // Chưa đặt Secrets: thoát êm để GitHub không gửi mail báo lỗi mỗi 5 phút
    console.log('::warning::Chưa đặt secret MONGODB_URI trong Settings > Secrets and variables > Actions, bỏ qua lượt này.');
    return;
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const end = Date.now() + SECONDS * 1000;
  let n = 0;
  do {
    await tick({ noPoll: true });
    n++;
    if (Date.now() + 30000 >= end) break;
    // Thay vì ngủ 30 giây: lắng nghe tin Zalo (long polling), có tin là trả lời ngay
    const until = Date.now() + 30000;
    do {
      const left = Math.floor((until - Date.now()) / 1000) - 1;
      if (left < 1) break;
      await zalobot.poll(Math.min(25, left)).catch((e) => console.error('[zalobot]', e.message));
    } while (Date.now() < until - 2000);
    if (Date.now() < until) await sleep(until - Date.now());
  } while (Date.now() < end);
  console.log(`[tick] xong ${n} lượt`);
  await mongoose.disconnect();
})().catch((e) => { console.error('[tick]', e.message); process.exit(1); });
