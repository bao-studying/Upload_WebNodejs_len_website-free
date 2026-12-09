const { Job, Log } = require('./models');
const { parts, render } = require('./template');
const { sendMail, zaloReport } = require('./notify');

const TZ = () => process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
const CATCHUP = () => Number(process.env.CATCHUP_MINUTES || 120);        // gửi bù tối đa bao lâu sau giờ hẹn
const MAX_RETRIES = () => Number(process.env.MAX_RETRIES || 5);          // số lần thử lại sau lần đầu
const RETRY_MIN = () => Number(process.env.RETRY_DELAY_MINUTES || 2);    // cách nhau bao lâu
const LOCK_MIN = 5; // khóa tạm trong lúc một lượt gửi đang chạy

const fmt = (d) => { const p = parts(d, TZ()); return `${p.hh}:${p.mm} ${p.d}/${p.m}/${p.y}`; };

// Gửi cho danh sách người nhận. `at` = thời điểm lượt gửi bắt đầu => ngày giờ trong nội dung luôn khớp ngày đó, kể cả khi thử lại muộn
async function deliver(job, recipients, at) {
  const subject = render(job.subject, TZ(), at);
  const body = render(job.content, TZ(), at);
  const res = await Promise.allSettled(recipients.map((to) => sendMail(to, subject, body)));
  const failed = [];
  res.forEach((r, i) => r.status === 'rejected' && failed.push({ to: recipients[i], error: r.reason.message }));
  return { subject, sent: recipients.length - failed.length, failed };
}

// Gửi thử thủ công từ trang quản trị: 1 lần, không tự thử lại
async function runJob(job, manual = true) {
  const { subject, sent, failed } = await deliver(job, job.recipients, new Date());
  const status = !failed.length ? 'ok' : sent ? 'partial' : 'fail';
  await Log.create({ jobId: job._id, jobName: job.name, status, sent, failed: failed.length, error: failed[0]?.error, manual, attempt: 1 });
  await zaloReport(
    `${status === 'ok' ? '✅' : '❌'} [Gửi thử] ${job.name}\nLúc: ${fmt(new Date())}\nTiêu đề: ${subject}\nThành công: ${sent}/${job.recipients.length}` +
    (failed.length ? `\nLỗi: ${failed[0].error}` : '')
  );
  return { status, sent, failed: failed.length, error: failed[0]?.error };
}

// Một lượt gửi theo lịch (lần đầu hoặc lần thử lại)
async function attempt(job, recipients, runAt, n) {
  const { subject, sent, failed } = await deliver(job, recipients, runAt);
  const left = failed.map((f) => f.to);
  const done = left.length === 0;
  const exhausted = !done && n > MAX_RETRIES();
  const status = done ? 'ok' : sent ? 'partial' : 'fail';

  await Log.create({ jobId: job._id, jobName: job.name, status, sent, failed: failed.length, error: failed[0]?.error, attempt: n });
  await Job.updateOne({ _id: job._id }, {
    attempts: n,
    pending: done || exhausted ? [] : left,
    nextRetryAt: new Date(Date.now() + RETRY_MIN() * 60 * 1000),
  });

  // Chỉ báo Zalo khi: xong hẳn, hết lượt thử lại, hoặc lỗi lần đầu (để biết sắp thử lại)
  const total = job.recipients.length;
  const head = `${job.name}\nLúc: ${fmt(runAt)}\nTiêu đề: ${subject}\n`;
  if (done) {
    await zaloReport(`✅ ${head}Đã gửi đủ ${total}/${total}${n > 1 ? ` (xong ở lần thử ${n})` : ''}`);
  } else if (exhausted) {
    await zaloReport(`❌ ${head}Bỏ cuộc sau ${n} lần. Chưa gửi được ${left.length}/${total}: ${left.join(', ')}\nLỗi: ${failed[0].error}`);
  } else if (n === 1) {
    await zaloReport(`⚠️ ${head}Lần đầu lỗi (${left.length}/${total} chưa gửi được), tự thử lại sau ${RETRY_MIN()} phút.\nLỗi: ${failed[0].error}`);
  }
}

async function tick() {
  try {
    const now = new Date();
    const p = parts(now, TZ());
    const today = `${p.y}-${p.m}-${p.d}`;
    const nowMin = Number(p.hh) * 60 + Number(p.mm);

    // 1) Gửi theo lịch, gồm cả gửi bù khi server vừa thức dậy
    for (const job of await Job.find({ active: true, days: p.wd })) {
      const [h, m] = job.time.split(':').map(Number);
      const late = nowMin - (h * 60 + m);
      if (late < 0 || late > CATCHUP()) continue;
      const claimed = await Job.findOneAndUpdate(
        { _id: job._id, lastRunDate: { $ne: today } },
        { lastRunDate: today, runAt: now, attempts: 0, pending: job.recipients, nextRetryAt: new Date(now.getTime() + LOCK_MIN * 60 * 1000) }
      );
      if (claimed) await attempt(job, job.recipients, now, 1);
    }

    // 2) Thử lại những người nhận còn lỗi
    for (const job of await Job.find({ 'pending.0': { $exists: true }, nextRetryAt: { $lte: now } })) {
      if (now - job.runAt > CATCHUP() * 60 * 1000) {
        const left = job.pending;
        await Job.updateOne({ _id: job._id }, { pending: [] });
        await Log.create({ jobId: job._id, jobName: job.name, status: 'fail', sent: 0, failed: left.length, error: 'Quá hạn gửi bù', attempt: job.attempts });
        await zaloReport(`❌ ${job.name}\nQuá hạn gửi bù, bỏ qua ${left.length} người: ${left.join(', ')}`);
        continue;
      }
      const claimed = await Job.findOneAndUpdate(
        { _id: job._id, attempts: job.attempts, nextRetryAt: job.nextRetryAt },
        { nextRetryAt: new Date(now.getTime() + LOCK_MIN * 60 * 1000) }
      );
      if (claimed) await attempt(job, job.pending, job.runAt, job.attempts + 1);
    }
  } catch (e) {
    console.error('[tick]', e.message);
  }
}

function start() {
  setInterval(tick, 30 * 1000);
  tick(); // chạy ngay khi server thức dậy để gửi bù
  console.log('Scheduler chạy (mỗi 30 giây)');
}

module.exports = { start, runJob, tick };
