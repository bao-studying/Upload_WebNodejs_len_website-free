const mongoose = require('mongoose');

const Job = mongoose.model('Job', new mongoose.Schema({
  name: { type: String, required: true },
  channel: { type: String, enum: ['email', 'sms', 'both'], default: 'email' }, // kênh gửi: email | sms (nhắc qua Zalo) | cả hai
  recipients: [String],
  phones: [String],          // số điện thoại nhận SMS (đã chuẩn hóa)
  senderName: { type: String, default: '' }, // tên người gửi hiện ở ô "From"; trống = dùng BREVO_SENDER_NAME
  subject: { type: String, default: '' },    // chỉ bắt buộc khi gửi email
  content: { type: String, required: true },
  days: [Number],            // 0 = Chủ Nhật ... 6 = Thứ Bảy
  monthDays: [Number],       // ngày trong tháng (1-31), gửi hằng tháng
  time: { type: String, required: true }, // "HH:mm"
  active: { type: Boolean, default: true },
  lastRunDate: String,       // "YYYY-MM-DD" ngày đã gửi gần nhất (chống gửi trùng)
  runAt: Date,               // thời điểm bắt đầu lượt gửi hiện tại (dùng để render ngày giờ)
  attempts: { type: Number, default: 0 },
  pending: [String],         // người nhận còn lỗi, chờ thử lại
  nextRetryAt: Date,
}, { timestamps: true }));

// Email: danh sách người nhận hay dùng, chọn nhanh khi tạo lịch
const Contact = mongoose.model('Contact', new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  label: { type: String, default: '' },
  active: { type: Boolean, default: true },
}, { timestamps: true }));

// Tin Zalo đã xử lý (tránh trả lời 2 lần khi có nhiều nơi cùng đọc)
const ZaloSeen = mongoose.model('ZaloSeen', new mongoose.Schema({
  _id: String,
  at: { type: Date, default: Date.now, expires: 172800 },
}));

// Người dùng đã kết nối với bot Zalo (nhận báo cáo riêng) và mã kết nối tạm thời (hết hạn sau 10 phút)
const Subscriber = mongoose.model('Subscriber', new mongoose.Schema({
  _id: String,
  name: { type: String, default: '' },
  at: { type: Date, default: Date.now },
}));
const Pairing = mongoose.model('Pairing', new mongoose.Schema({
  _id: String,
  at: { type: Date, default: Date.now, expires: 600 },
}));

const Log = mongoose.model('Log', new mongoose.Schema({
  jobId: mongoose.Schema.Types.ObjectId,
  jobName: String,
  status: String,            // ok | partial | fail
  channel: String,           // 'sms' = nhắc SMS qua Zalo; trống = email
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

// Nội dung SMS quá dài để nhét vào link: lưu tạm, link chỉ mang mã (tự xóa sau 7 ngày)
const SmsLink = mongoose.model('SmsLink', new mongoose.Schema({
  token: { type: String, required: true, unique: true },
  phones: [String],
  body: String,
  jobName: String,
  createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 },
}));

module.exports = { Job, Log, Mail, Contact, ZaloSeen, Subscriber, Pairing, SmsLink };
