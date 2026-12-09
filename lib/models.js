const mongoose = require('mongoose');

const Job = mongoose.model('Job', new mongoose.Schema({
  name: { type: String, required: true },
  recipients: [String],
  subject: { type: String, required: true },
  content: { type: String, required: true },
  days: [Number],            // 0 = Chủ Nhật ... 6 = Thứ Bảy
  time: { type: String, required: true }, // "HH:mm"
  active: { type: Boolean, default: true },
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

module.exports = { Job, Log };
