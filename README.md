# Upload_WebNodejs_len_website-free

## Auto Mail + Zalo Bot

Gửi mail tự động theo lịch tuần qua **Brevo**, báo cáo kết quả qua **Zalo bot**. Nội dung tự cập nhật ngày giờ mỗi lần gửi.

## Biến trong nội dung (bấm nút chọn sẵn dưới ô nội dung)
`{{date}}` 22/12/2026 · `{{day}}` · `{{month}}` · `{{year}}` · `{{weekday}}` Thứ Ba · `{{time}}` · `{{datetime}}`
Cộng/trừ ngày: `{{date+1}}` (ngày mai), `{{date-1}}` (hôm qua).

## Chạy local
```bash
cp .env.example .env   # điền giá trị
npm install
npm start              # http://localhost:3000
```

## Deploy Render
1. Push repo lên GitHub (nhánh `main`).
2. Render → New → Blueprint → chọn repo (đọc `render.yaml`), hoặc New Web Service.
3. Điền env: `MONGODB_URI`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `ZALO_BOT_TOKEN`, `ZALO_CHAT_ID`.
4. Mỗi commit lên `main` Render tự deploy.

## Cơ chế gửi bù và thử lại
- **Server ngủ**: Render free thức dậy mất ~2-3 phút. Ngay khi chạy lại, hệ thống gửi bù mọi lịch đã quá giờ hẹn trong `CATCHUP_MINUTES` (mặc định 120 phút), không gửi trùng.
- **Gửi lỗi** (Brevo lỗi, mạng chưa sẵn sàng...): chỉ thử lại những người chưa nhận được, mỗi `RETRY_DELAY_MINUTES` phút, tối đa `MAX_RETRIES` lần (mặc định 1 phút x 10 lần, tổng ~10 phút, đủ cho lúc Render thức dậy).
- Ngày giờ trong nội dung luôn tính theo lúc bắt đầu lượt gửi, nên thử lại muộn vẫn ra đúng ngày.
- Zalo báo: lỗi lần đầu (kèm thông báo sẽ thử lại), xong hẳn, hoặc bỏ cuộc. Không báo từng lần thử lại để tránh spam.
- Nút "Gửi thử ngay" chỉ gửi 1 lần, không thử lại.
- Tin Zalo gồm: tên lịch, giờ gửi, tiêu đề, người gửi, nội dung (tối đa 500 ký tự), từng người đã nhận kèm link xem mail trong Brevo (`app.brevo.com/transactional/email/preview/uuid/...`, cần đăng nhập Brevo), từng người lỗi kèm lý do. Tin dài tự tách thành nhiều tin. App tra uuid qua API Brevo sau khi gửi; nếu Brevo chưa kịp ghi log thì tin Zalo chỉ hiện mã messageId để tra tay trong Transactional → Logs. Mail đã gửi lưu trong MongoDB 30 ngày.

## Tự đánh thức Render (cron-job.org)
Render free ngủ khi không có ai truy cập, nên đến giờ hẹn mà server ngủ thì mail không đi. App tự tạo lịch trên [cron-job.org](https://cron-job.org) để gọi `/health` **trước giờ gửi `WAKE_LEAD_MINUTES` phút** (mặc định 2).
1. cron-job.org → Settings → tạo API key (để trống giới hạn IP, vì IP của Render có thể đổi).
2. Trên Render đặt biến `CRONJOB_API_KEY` (không đưa vào code hay repo).
3. Thêm, sửa, xóa lịch gửi sẽ tự thêm, sửa, xóa lịch đánh thức tương ứng. Tab Zalo có nút **Đồng bộ lại** để tạo lại toàn bộ (cũng dùng khi đổi địa chỉ app).
- Lịch gửi tắt thì lịch đánh thức cũng tắt. Lỗi từ cron-job.org không làm hỏng việc lưu lịch gửi, chỉ hiện ở màn xem lịch.
- cron-job.org giới hạn 100 lệnh API mỗi ngày và tạo mới tối đa 5 lệnh mỗi phút, nên app chỉ gọi API khi bạn thêm, sửa, xóa hoặc bấm đồng bộ.
- Chỉ đánh thức quanh giờ gửi. Bấm "Gửi thử ngay" lúc server đang ngủ vẫn phải chờ 1 đến 3 phút để server dậy.

## Lưu ý
- **Trang quản trị hiện chưa có đăng nhập**: ai biết link đều xem/sửa/gửi được. Cần thêm đăng nhập trước khi chia sẻ link.
- Server ngủ thì mail trễ vài phút. Muốn đúng giờ hơn, dùng UptimeRobot ping `https://<app>.onrender.com/health` mỗi 5 phút.
- `BREVO_SENDER_EMAIL` phải là sender đã xác minh trong Brevo.
- Zalo: endpoint mặc định `https://bot-api.zaloplatforms.com/bot<TOKEN>/sendMessage` (body `chat_id`, `text`). Nếu Zalo đổi, chỉ cần sửa `ZALO_API_BASE` hoặc `lib/notify.js`.

## Cấu trúc repo
- Thư mục gốc: hệ thống gửi mail tự động + báo cáo Zalo (Render chạy `npm start` → `server.js`).
- `testwebsite/`: bản demo "Hello Heroku" cũ, giữ nguyên, không ảnh hưởng.
