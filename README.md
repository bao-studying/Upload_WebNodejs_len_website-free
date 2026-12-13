# Upload_WebNodejs_len_website-free

## Auto Mail + Zalo Bot

Gửi mail tự động theo lịch tuần qua **Brevo**, báo cáo kết quả qua **Zalo bot**. Nội dung tự cập nhật ngày giờ mỗi lần gửi.

## Biến trong nội dung (bấm nút chọn sẵn dưới ô nội dung)
Dạng tiếng Việt (nút chèn trong giao diện): `{Ngày gửi}` 22/12/2026 · `{Ngày}` · `{Tháng}` · `{Năm}` · `{Thứ}` Thứ Ba · `{Giờ}` · `{Ngày giờ}` · `{Ngày mai}` · `{Hôm qua}`
Dạng cũ vẫn dùng được: `{{date}}` · `{{day}}` · `{{month}}` · `{{year}}` · `{{weekday}}` · `{{time}}` · `{{datetime}}`, cộng/trừ ngày: `{{date+1}}` (ngày mai), `{{date-1}}` (hôm qua).

## Giao diện (mobile trước)
- Thanh trên và thanh dưới **cố định** ở mọi trang, kể cả khi mở popup. Thanh dưới có 4 tab: **Trang chủ** (báo cáo hôm nay), **Nội dung** (danh sách lịch, vuốt dòng sang trái để Xoá / Sửa, bấm vào dòng để xem chi tiết), **Tạo mới** (form tạo lịch), **Lịch sử** (nhật ký gửi, lọc, tìm kiếm).
- Chuông: cảnh báo hôm nay. Avatar: ngăn **Tài khoản** (đổi sáng/tối, trạng thái Brevo/Zalo, tra chat id Zalo, đánh thức server, hướng dẫn).
- Lịch gửi chọn theo **thứ trong tuần** hoặc, ở mục **Nâng cao**, theo **các ngày cụ thể trong tháng** (ví dụ 5, 15, 25 hằng tháng). Hai kiểu loại trừ nhau trên giao diện; phía server nếu có cả hai thì ngày nào khớp một trong hai đều gửi.
- `GET /api/status` cho biết Brevo/Zalo đã cấu hình chưa (không lộ khóa). `GET /api/logs?limit=` (mặc định 30, tối đa 500).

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

## Gửi SMS miễn phí qua Zalo bot (dùng SIM điện thoại của bạn)

Mỗi lịch có **Kênh gửi**: Email, SMS qua Zalo, hoặc Cả hai. Kênh SMS không tốn phí dịch vụ ngoài vì tin được gửi bằng gói cước SIM của điện thoại bạn.

Luồng chạy:
1. Đến giờ hẹn, app thay biến ngày giờ thật (`{Ngày gửi}`, `{Thứ}`...) vào nội dung.
2. Zalo bot nhắn cho bạn: tên lịch, danh sách số nhận, nội dung và một link `/sms-redirect?to=...&body=...` (link là dòng cuối của tin).
3. Bạn chạm link trên điện thoại. Trang trung gian tự mở ứng dụng Tin nhắn mặc định (iOS dùng `sms:/open?addresses=...&body=...`, Android dùng `sms:số1,số2?body=...`), điền sẵn số và nội dung. Bạn chỉ cần bấm Gửi.

Trên giao diện:
- **Tạo mới / Sửa**: chọn kênh, nhập danh sách số điện thoại (nhiều số cách nhau bằng dấu phẩy; tự bỏ khoảng trắng, dấu chấm, gạch; `00` đầu đổi thành `+`; tối đa 50 số, nội dung SMS tối đa 1000 ký tự). Lịch chỉ SMS không cần email hay tiêu đề.
- **Xem trước** và **chi tiết lịch** có nút **Mở thử SMS** để kiểm tra nội dung trên điện thoại.
- **Gửi thử** với lịch có SMS: Zalo bot nhắn tin nhắc kèm link (không có SMS nào tự gửi đi).

Điều kiện và lưu ý:
- Cần `ZALO_BOT_TOKEN` và `ZALO_CHAT_ID`, và `PUBLIC_URL` (hoặc `RENDER_EXTERNAL_URL` do Render tự đặt) để tạo link. Thiếu thì lịch sử ghi thất bại kèm lý do.
- Lịch sử ghi mỗi lần nhắc SMS (đơn vị SĐT). "Thành công" nghĩa là tin nhắc đã tới Zalo, không phải SMS đã gửi đi (app không biết bạn có bấm Gửi hay không).
- Link chứa số điện thoại và nội dung trong địa chỉ. Nội dung dài thì app lưu tạm và link chỉ mang mã (tự xoá sau 7 ngày). Trang `/sms-redirect` không cần đăng nhập, nên đừng chia sẻ link.
- Tin nhắc SMS đi tới chủ (`ZALO_CHAT_ID`) và mọi người đã kết nối với bot, giống báo cáo thường.
- Gửi nhiều người cùng lúc: cách điền nhiều số của ứng dụng Tin nhắn khác nhau tuỳ máy. Một số máy tạo nhóm chat thay vì gửi riêng từng người. Nên bấm "Mở thử SMS" trên máy của bạn trước.
- Khi mở trang bằng máy tính, trang chỉ hiện nội dung và nút sao chép, không tự mở SMS.

## Cơ chế gửi bù và thử lại
- **Server ngủ**: Render free thức dậy mất ~2-3 phút. Ngay khi chạy lại, hệ thống gửi bù mọi lịch đã quá giờ hẹn trong `CATCHUP_MINUTES` (mặc định 120 phút), không gửi trùng.
- **Gửi lỗi** (Brevo lỗi, mạng chưa sẵn sàng...): chỉ thử lại những người chưa nhận được, mỗi `RETRY_DELAY_MINUTES` phút, tối đa `MAX_RETRIES` lần (mặc định 1 phút x 10 lần, tổng ~10 phút, đủ cho lúc Render thức dậy).
- Ngày giờ trong nội dung luôn tính theo lúc bắt đầu lượt gửi, nên thử lại muộn vẫn ra đúng ngày.
- Zalo báo: lỗi lần đầu (kèm thông báo sẽ thử lại), xong hẳn, hoặc bỏ cuộc. Không báo từng lần thử lại để tránh spam.
- Nút "Gửi thử ngay" chỉ gửi 1 lần, không thử lại.
- Tin Zalo gồm: tên lịch, giờ gửi, tiêu đề, người gửi, nội dung (tối đa 500 ký tự), từng người đã nhận kèm link xem mail trong Brevo (`app.brevo.com/transactional/email/preview/uuid/...`, cần đăng nhập Brevo), từng người lỗi kèm lý do. Tin dài tự tách thành nhiều tin. App tra uuid qua API Brevo sau khi gửi; nếu Brevo chưa kịp ghi log thì tin Zalo chỉ hiện mã messageId để tra tay trong Transactional → Logs. Mail đã gửi lưu trong MongoDB 30 ngày.

## Lưu ý
- **Trang quản trị hiện chưa có đăng nhập**: ai biết link đều xem/sửa/gửi được. Cần thêm đăng nhập trước khi chia sẻ link.
- Server ngủ thì mail trễ vài phút. Muốn đúng giờ hơn, dùng UptimeRobot ping `https://<app>.onrender.com/health` mỗi 5 phút.
- `BREVO_SENDER_EMAIL` phải là sender đã xác minh trong Brevo.
- Zalo: endpoint mặc định `https://bot-api.zaloplatforms.com/bot<TOKEN>/sendMessage` (body `chat_id`, `text`). Nếu Zalo đổi, chỉ cần sửa `ZALO_API_BASE` hoặc `lib/notify.js`.

## Cấu trúc repo
- Thư mục gốc: hệ thống gửi mail tự động + báo cáo Zalo (Render chạy `npm start` → `server.js`).
- `testwebsite/`: bản demo "Hello Heroku" cũ, giữ nguyên, không ảnh hưởng.

## Gửi mail đúng giờ không cần server Render thức (GitHub Actions)
Render free ngủ nên không đảm bảo gửi đúng giờ, vì vậy repo có sẵn workflow `.github/workflows/tick.yml`: cứ 5 phút GitHub tự chạy `scripts/tick.js` (cùng logic scheduler: gửi theo lịch, gửi bù, thử lại, báo Zalo). Repo công khai thì Actions miễn phí.

Cách bật:
1. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**, tạo các secret (giá trị lấy từ Environment trên Render): `MONGODB_URI`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, và nếu dùng thì `BREVO_SENDER_NAME`, `ZALO_BOT_TOKEN`, `ZALO_CHAT_ID`.
2. Tab **Actions** → chọn workflow "Gửi mail theo lịch" → **Run workflow** để chạy thử, xem log.
3. MongoDB Atlas → Network Access phải cho phép `0.0.0.0/0` (giống khi dùng Render).

Lưu ý: GitHub có thể trễ vài phút ở giờ cao điểm, lịch nằm trong cửa sổ gửi bù (`CATCHUP_MINUTES`, mặc định 120) vẫn được gửi; repo không có hoạt động 60 ngày thì GitHub tự tắt lịch chạy, vào tab Actions bật lại. Chạy cùng server Render không bị gửi trùng.

## Lệnh trong Zalo bot
Nhắn cho bot (đúng cuộc trò chuyện đã đặt `ZALO_CHAT_ID`). Cuối mỗi tin báo cáo có link web (nếu đã đặt `PUBLIC_URL`):
- `?` — danh sách lệnh.
- `!` — bot là gì, dùng để làm gì, liên hệ (`CONTACT_EMAIL`, mặc định giabaonhe123@gmail.com) và link web (`PUBLIC_URL`).
- `next` — lịch gửi tiếp theo kèm danh sách email nhận.
- `lich` — tất cả lịch đang bật. `gan nhat` — kết quả các lần gửi gần đây.

Cần đặt `PUBLIC_URL` (link Render của bạn) trong env Render và secret GitHub để có link web. Bot đọc tin mỗi ~30 giây khi GitHub Actions hoặc server đang chạy nên trả lời có thể chậm đến nửa phút.

## Kết nối người khác với bot Zalo
Không cần vào Render. Trên web: Tài khoản đã mở > Cấu hình hệ thống > **Kết nối Zalo** > *Tạo mã kết nối* (mã dùng được 10 phút). Người cần nhận báo cáo mở bot trên Zalo, nhắn `ketnoi MÃ` là xong; từ đó họ nhận báo cáo mỗi lần gửi mail. Nhắn `huy` để tự ngắt kết nối, hoặc xoá họ trong danh sách trên web.
Tuỳ chọn: đặt `ZALO_BOT_LINK` (link mở bot) để trang web hiện nút mở bot nhanh.

## Bot Zalo trả lời ngay bằng webhook (tuỳ chọn)
Đặt biến `ZALO_WEBHOOK=1` trên Render: khi server khởi động sẽ tự đăng ký `PUBLIC_URL/zalo/webhook` với Zalo (mã bí mật tự sinh từ token). Khi đó Zalo đẩy tin về server nên bot trả lời tức thì, không cần GitHub Actions nghe tin. Xoá biến (hoặc đặt khác 1) rồi deploy lại thì server tự gỡ webhook và quay về đọc tin bằng getUpdates. Lưu ý: Render ngủ thì tin gửi đến lúc đó có thể bị mất.
