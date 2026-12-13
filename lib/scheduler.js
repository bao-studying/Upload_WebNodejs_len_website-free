const crypto = require('crypto');
const { Job, Log, Mail } = require('./models');
const { parts, render } = require('./template');
const { sendMail, zaloReport } = require('./notify');
const zalobot = require('./zalobot');
const sms = require('./sms');

const TZ = () => process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Kênh gửi của lịch: email | sms | both (lịch cũ chưa có trường này = email)
const hasEmail = (job) => (job.channel || 'email') !== 'sms';
const hasSms = (job) => (job.channel || 'email') !== 'email';
const CATCHUP = () => Number(process.env.CATCHUP_MINUTES || 120);        // gửi bù tối đa bao lâu sau giờ hẹn
const MAX_RETRIES = () => Number(process.env.MAX_RETRIES || 10);          // số lần thử lại sau lần đầu
const RETRY_MIN = () => Number(process.env.RETRY_DELAY_MINUTES || 1);    // cách nhau bao lâu
const LOCK_MIN = 5; // khóa tạm trong lúc một lượt gửi đang chạy

const fmt = (d) => { const p = parts(d, TZ()); return `${p.hh}:${p.mm} ${p.d}/${p.m}/${p.y}`; };

// Gửi cho danh sách người nhận. `at` = thời điểm lượt gửi bắt đầu => ngày giờ trong nội dung luôn khớp ngày đó, kể cả khi thử lại muộn
async function deliver(job, recipients, at, manual = false) {
  const subject = render(job.subject, TZ(), at);
  const body = render(job.content, TZ(), at);
  const res = await Promise.allSettled(recipients.map((to) => sendMail(to, subject, body, job.senderName)));
  const failed = [];
  const saved = [];
  res.forEach((r, i) => {
    if (r.status === 'rejected') return failed.push({ to: recipients[i], error: r.reason.message });
    saved.push({ token: crypto.randomBytes(16).toString('hex'), jobId: job._id, jobName: job.name, runAt: at, to: recipients[i], subject, body, messageId: r.value?.messageId, manual });
  });
  // Lưu mail đã gửi để có link xem; lỗi lưu không được làm hỏng luồng gửi
  if (saved.length) await Mail.insertMany(saved).catch((e) => console.error('[mail] không lưu được:', e.message));
  return { subject, sent: saved.length, failed };
}

// Phần chi tiết cho tin Zalo: ai đã nhận (kèm link xem mail) và ai còn lỗi (kèm lý do)
const MAX_LIST = 20;
const PREVIEW = 500;
async function details(job, runAt, failed) {
  const mails = await Mail.find({ jobId: job._id, runAt }).sort({ createdAt: 1 }).catch(() => []);
  const body = render(job.content, TZ(), runAt).trim();
  const out = [`\nNội dung:\n${body.length > PREVIEW ? body.slice(0, PREVIEW) + '…' : body}`];
  if (mails.length) {
    out.push(`\nĐã gửi tới (${mails.length}):`);
    mails.slice(0, MAX_LIST).forEach((m) => out.push(`• ${m.to}`));
    if (mails.length > MAX_LIST) out.push(`… và ${mails.length - MAX_LIST} người khác`);
  }
  if (failed.length) {
    out.push('\n⚠️ Chưa gửi được:');
    failed.slice(0, MAX_LIST).forEach((f) => out.push(`• ${f.to}\n  Lý do: ${f.error}`));
    if (failed.length > MAX_LIST) out.push(`… và ${failed.length - MAX_LIST} người khác`);
  }
  return out.join('\n');
}

// Kênh SMS: Zalo bot nhắn kèm link /sms-redirect. Bấm link trên điện thoại sẽ mở ứng dụng Tin nhắn điền sẵn số và nội dung.
// "Gửi thành công" ở đây nghĩa là tin nhắc đã tới Zalo; người dùng vẫn phải bấm Gửi trong ứng dụng Tin nhắn.
const SMS_PREVIEW = 400;
async function remindSms(job, at, manual = false) {
  const phones = job.phones || [];
  const body = render(job.content, TZ(), at).trim();
  let ok = false;
  let error = '';
  let link = '';
  try {
    if (!phones.length) error = 'Lịch chưa có số điện thoại';
    else if (!(link = await sms.linkFor(phones, body))) error = 'Chưa có địa chỉ web của app (PUBLIC_URL hoặc RENDER_EXTERNAL_URL) nên không tạo được link SMS';
    else {
      const text = [
        `Nhắc gửi SMS${manual ? ' (gửi thử)' : ''}: ${job.name}`,
        `Lúc: ${fmt(at)}`,
        `Người nhận (${phones.length}): ${phones.slice(0, 10).join(', ')}${phones.length > 10 ? ` … và ${phones.length - 10} số khác` : ''}`,
        `Nội dung:\n${body.length > SMS_PREVIEW ? body.slice(0, SMS_PREVIEW) + '…' : body}`,
        '',
        'Bấm link trên điện thoại để mở Tin nhắn (số và nội dung đã điền sẵn), rồi bấm Gửi:',
        link,
      ].join('\n');
      // Link là việc cần làm ngay nên thử tối đa 3 lần khi Zalo lỗi tạm thời
      for (let i = 0; i < 3 && !ok; i++) {
        if (i) await sleep(3000);
        ({ ok, error } = await zaloReport(text, { foot: false }));
      }
    }
  } catch (e) {
    ok = false;
    error = e.message;
  }
  await Log.create({ jobId: job._id, jobName: job.name, channel: 'sms', status: ok ? 'ok' : 'fail', sent: ok ? phones.length : 0, failed: ok ? 0 : phones.length, error: ok ? undefined : error, manual, attempt: 1 });
  return { ok, error, phones: phones.length };
}

// Gửi thử thủ công từ trang quản trị: 1 lần, không tự thử lại
// only: gửi thử email riêng cho 1 địa chỉ (không bắt buộc), trống = gửi theo đúng kênh của lịch
async function runJob(job, manual = true, only = '') {
  const at = new Date();
  const out = { status: 'ok', sent: 0, failed: 0, error: '' };
  if (only && !hasEmail(job)) throw new Error('Lịch này chỉ gửi SMS nên không gửi thử email được');
  if (hasEmail(job)) {
    const list = only ? [only] : job.recipients;
    const { subject, sent, failed } = await deliver(job, list, at, manual);
    const status = !failed.length ? 'ok' : sent ? 'partial' : 'fail';
    await Log.create({ jobId: job._id, jobName: job.name, status, sent, failed: failed.length, error: failed[0]?.error, manual, attempt: 1 });
    await zaloReport(
      `${status === 'ok' ? '✅' : '❌'} [Gửi thử] ${job.name}\nLúc: ${fmt(at)}\nTiêu đề: ${subject}\nThành công: ${sent}/${list.length}` +
      (await details(job, at, failed))
    );
    Object.assign(out, { status, sent, failed: failed.length, error: failed[0]?.error });
  }
  if (!only && hasSms(job)) {
    const r = await remindSms(job, at, manual);
    out.sms = r;
    if (!hasEmail(job)) Object.assign(out, { status: r.ok ? 'ok' : 'fail', sent: r.ok ? r.phones : 0, failed: r.ok ? 0 : r.phones, error: r.error });
    else if (!r.ok && out.status === 'ok') out.status = 'partial';
  }
  return out;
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
    await zaloReport(`✅ ${head}Đã gửi đủ ${total}/${total}${n > 1 ? ` (xong ở lần thử ${n})` : ''}` + (await details(job, runAt, [])));
  } else if (exhausted) {
    await zaloReport(`❌ ${head}Bỏ cuộc sau ${n} lần. Chưa gửi được ${left.length}/${total}` + (await details(job, runAt, failed)));
  } else if (n === 1) {
    await zaloReport(`⚠️ ${head}Lần đầu lỗi (${left.length}/${total} chưa gửi được), tự thử lại sau ${RETRY_MIN()} phút.` + (await details(job, runAt, failed)));
  }
}

async function tick(opt = {}) {
  try {
    const now = new Date();
    const p = parts(now, TZ());
    const today = `${p.y}-${p.m}-${p.d}`;
    const nowMin = Number(p.hh) * 60 + Number(p.mm);

    // 1) Gửi theo lịch, gồm cả gửi bù khi server vừa thức dậy
    const due = (await Job.find({ active: true })).filter((j) => j.days.includes(p.wd) || (j.monthDays || []).includes(Number(p.d)));
    for (const job of due) {
      const [h, m] = job.time.split(':').map(Number);
      const late = nowMin - (h * 60 + m);
      if (late < 0 || late > CATCHUP()) continue;
      const claimed = await Job.findOneAndUpdate(
        { _id: job._id, lastRunDate: { $ne: today } },
        { lastRunDate: today, runAt: now, attempts: 0, pending: hasEmail(job) ? job.recipients : [], nextRetryAt: new Date(now.getTime() + LOCK_MIN * 60 * 1000) }
      );
      if (claimed) {
        // SMS trước: link nhắc là việc cần làm ngay, không để chờ email (Brevo có thể chậm vài giây)
        if (hasSms(job)) await remindSms(job, now).catch((e) => console.error('[sms]', e.message));
        if (hasEmail(job)) await attempt(job, job.recipients, now, 1);
      }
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
  if (!opt.noPoll) await zalobot.poll().catch((e) => console.error('[zalobot]', e.message));
}

function start() {
  setInterval(tick, 30 * 1000);
  tick(); // chạy ngay khi server thức dậy để gửi bù
  console.log('Scheduler chạy (mỗi 30 giây)');
}

module.exports = { start, runJob, tick };
