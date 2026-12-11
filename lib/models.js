const mongoose = require('mongoose');

const Job = mongoose.model('Job', new mongoose.Schema({
  name: { type: String, required: true },
  recipients: [String],
  senderName: { type: String, default: '' }, // tên người gửi hiện ở ô "From"; trống = dùng BREVO_SENDER_NAME
  subject: { type: String, required: true },
  content: { type: String, required: true },
  days: [Number],            // 0 = Chủ Nhật ... 6 = Thứ Bảy
  monthDays: [Number],       // ngày trong tháng (1-31), gửi hằng tháng
  time: { type: String, required: true }, // "HH:mm"
  active: { type: Boolean, default: true },
  wakeAt: { type: String, default: '' },     // giờ đánh thức đã đặt trên cron-job.org (HH:mm)
  wakeJobId: Number,         // id lịch đánh thức tương ứng trên cron-job.org
  wakeError: { type: String, default: '' }, // lỗi lần đồng bộ gần nhất (trống = ổn)
  lastRunDate: String,       // "YYYY-MM-DD" ngày đã gửi gần nhất (chống gửi trùng)
  runAt: Date,               // thời điểm bắt đầu lượt gửi hiện tại (dùng để render ngày giờ)
  attempts: { type: Number, default: 0 },
  pending: [String],         // người nhận còn lỗi, chờ thử lại
  nextRetryAt: Date,
}, { timestamps: true }));

const Log = mongoose.model('Log', new mongoose.Schema({
  jobId: mongoose.Schema.Types.ObjectId,
  jobName: String,
  status: String,            // ok | partial | fail
  sent: Number,
  failed: Number,
  error: String,
  manual: Boolean,
  attempt: Number,
}, { timestamps: true }));

// Mỗi mail đã gửi thành công tới 1 người: lưu lại để tạo link xem mail (tự xóa sau 30 ngày)
const mailSchema = new mongoose.Schema({
  token: { type: String, required: true, unique: true }, // chuỗi ngẫu nhiên trong link, khó đoán
  jobId: mongoose.Schema.Types.ObjectId,
  jobName: String,
  runAt: Date,               // thuộc lượt gửi nào (để gom lại khi báo Zalo)
  to: String,
  subject: String,
  body: String,
  messageId: String,         // id Brevo trả về, dùng tra trong Brevo > Transactional > Logs
  uuid: String,              // uuid của mail trong Brevo, dùng tạo link xem mail
  manual: Boolean,
}, { timestamps: true });
mailSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
mailSchema.index({ jobId: 1, runAt: 1 });
const Mail = mongoose.model('Mail', mailSchema);

module.exports = { Job, Log, Mail };
