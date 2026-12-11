// Đánh thức Render free: tự tạo lịch trên cron-job.org gọi /health TRƯỚC giờ gửi vài phút.
// Mỗi lịch gửi có đúng 1 lịch đánh thức bên cron-job.org (lưu id ở Job.wakeJobId).
// Chỉ gọi API khi thêm/sửa/xóa lịch hoặc bấm "Đồng bộ lại" (cron-job.org giới hạn 100 lệnh/ngày, tạo mới 5 lệnh/phút).
const API = 'https://api.cron-job.org';
const TZ = () => process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
const apiKey = () => (process.env.CRONJOB_API_KEY || '').trim();
const baseUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Đánh thức trước giờ gửi bao nhiêu phút (mặc định 5, tối đa 60). Render free cần 1-3 phút để dậy
function lead() {
  const raw = (process.env.WAKE_LEAD_MINUTES || '').trim();
  const n = raw === '' ? 5 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 60) : 5;
}

const keep = { ok: false, error: '', checkedAt: null };
function status() {
  return { configured: !!(apiKey() && baseUrl()), hasKey: !!apiKey(), hasUrl: !!baseUrl(), lead: lead(), keepAlive: { ...keep } };
}

const pad = (n) => String(n).padStart(2, '0');

// Giờ đánh thức = giờ gửi - lead. Nếu lùi qua nửa đêm (vd 00:01 - 2 phút = 23:59) thì ngày cũng lùi 1 ngày.
// Lịch theo ngày trong tháng: ngày 1 lùi về cuối tháng trước (28-31, đánh thừa vài lần cũng vô hại). Lịch có cả thứ lẫn ngày trong tháng: đánh thức mỗi ngày cho chắc.
function wakeSchedule(job) {
  const [h, m] = String(job.time).split(':').map(Number);
  let t = h * 60 + m - lead();
  let shift = 0;
  if (t < 0) { t += 1440; shift = -1; }
  const days = job.days || [];
  const monthDays = (job.monthDays || []).map(Number);
  let wdays = [...new Set(days.map((d) => (Number(d) + shift + 7) % 7))].sort((a, b) => a - b);
  let mdays = [-1];
  if (monthDays.length) {
    wdays = [-1];
    if (!days.length) {
      mdays = [...new Set(monthDays.flatMap((d) => (shift ? (d > 1 ? [d - 1] : [28, 29, 30, 31]) : [d])))].sort((a, b) => a - b);
    }
  }
  const hour = Math.floor(t / 60);
  const minute = t % 60;
  return {
    wakeAt: `${pad(hour)}:${pad(minute)}`,
    schedule: { timezone: TZ(), expiresAt: 0, hours: [hour], minutes: [minute], mdays, months: [-1], wdays },
  };
}

class WakeError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function call(method, path, body) {
  let r;
  try {
    r = await fetch(API + path, {
      method,
      headers: { authorization: `Bearer ${apiKey()}`, 'content-type': 'application/json', accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    throw new WakeError(`Không gọi được cron-job.org: ${e.message}`);
  }
  const raw = await r.text();
  if (!r.ok) {
    const why = r.status === 401 || r.status === 403 ? 'API key sai, hết hạn hoặc bị giới hạn IP'
      : r.status === 429 ? 'cron-job.org đang giới hạn tốc độ, thử lại sau 1 phút'
      : raw.slice(0, 150);
    throw new WakeError(`cron-job.org ${r.status}: ${why}`, r.status);
  }
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

// Tạo hoặc cập nhật lịch đánh thức của 1 lịch gửi. Trả { jobId, wakeAt }, hoặc null nếu chưa cấu hình
async function syncJob(job) {
  if (!status().configured) return null;
  const { schedule, wakeAt } = wakeSchedule(job);
  const body = {
    job: {
      title: `Auto Mail: ${job.name}`.slice(0, 100),
      url: `${baseUrl()}/health`,
      enabled: job.active !== false,
      saveResponses: false,
      requestMethod: 3, // HEAD: không tải nội dung, tránh báo "output too large" khi Render trả trang khởi động dài
      schedule,
    },
  };
  if (job.wakeJobId) {
    try {
      await call('PATCH', `/jobs/${job.wakeJobId}`, body);
      return { jobId: job.wakeJobId, wakeAt };
    } catch (e) {
      if (e.status !== 404) throw e; // bị xóa tay bên cron-job.org thì tạo lại
    }
  }
  const created = await call('PUT', '/jobs', body);
  if (!created.jobId) throw new WakeError('cron-job.org không trả về id của lịch vừa tạo');
  return { jobId: created.jobId, wakeAt };
}

// Xóa lịch đánh thức khi xóa lịch gửi (404 = đã xóa rồi, coi như xong)
async function removeJob(job) {
  if (!status().configured || !job.wakeJobId) return;
  try {
    await call('DELETE', `/jobs/${job.wakeJobId}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
}

// Job "giữ server thức": gọi /health mỗi 10 phút để Render free không ngủ (ngủ sau 15 phút không có truy cập). Dùng 1 job chung, tìm theo tiêu đề
const KEEP_TITLE = 'Auto Mail: giữ server thức';
// Mặc định TẮT: chỉ chạy khi đặt KEEP_ALIVE=1 (giữ server thức tốn gần hết 750 giờ/tháng của Render free)
async function syncKeepAlive() {
  if (!status().configured || !/^(1|true|yes)$/i.test((process.env.KEEP_ALIVE || '').trim())) return;
  try {
    const url = `${baseUrl()}/health`;
    const list = await call('GET', '/jobs');
    const mine = (list.jobs || []).find((j) => j.title === KEEP_TITLE);
    if (!mine || !mine.enabled || (mine.url && mine.url !== url)) {
      const body = { job: { title: KEEP_TITLE, url, enabled: true, saveResponses: false, requestMethod: 0,
        schedule: { timezone: TZ(), expiresAt: 0, hours: [-1], minutes: [0, 10, 20, 30, 40, 50], mdays: [-1], months: [-1], wdays: [-1] } } };
      if (mine) await call('PATCH', `/jobs/${mine.jobId}`, body); else await call('PUT', '/jobs', body);
    }
    keep.ok = true; keep.error = '';
  } catch (e) {
    keep.ok = false; keep.error = e.message;
    console.error('[wake] keep-alive:', e.message);
  }
  keep.checkedAt = new Date().toISOString();
}

module.exports = { status, wakeSchedule, syncJob, removeJob, sleep, syncKeepAlive };
