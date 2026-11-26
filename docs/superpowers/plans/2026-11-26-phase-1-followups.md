# Giai đoạn 1: việc tồn đọng chuyển sang các giai đoạn sau

Nguồn: các lượt review từng task và review toàn branch của giai đoạn 1 (commit `467829f..1ca5385`). Các mục dưới đây đều không chặn việc chốt giai đoạn 1. Phân loại theo thời điểm cần xử lý.

## Phải làm trước hoặc ngay đầu giai đoạn 3 (ván đấu realtime)
- **Presence:** khoá đơn `presence:{userID}` có thể báo offline sai tới 5 giây, cả trong một instance lẫn giữa nhiều instance. Cần đổi sang khoá riêng cho từng instance hoặc dùng set, nếu không sẽ phát `OpponentPresence` sai và xử thua oan sau 60 giây.
- **Khoá `rt:seq:{topic}`** chưa có TTL. Cần đặt TTL cho các topic `game:`.
- **Vé WebSocket cấp trước khi thu hồi phiên** vẫn dùng được trong tối đa 30 giây. Cần kiểm tra phiên còn hiệu lực ngay lúc đổi vé.
- **Ghép nối production và test đang tách đôi** (`cmd/api/main.go` và `internal/testenv/api.go`). Nên gom về một hàm dựng chung, vì lỗi đồng hồ phiên bị nil từng lọt qua chính khe này.

## Trước khi mở public (giai đoạn 5–6)
- **Tên hiển thị:** chặn ký tự fullwidth và chữ số không phải ASCII dễ gây nhầm lẫn (chống mạo danh admin).
- **Email:** chặn ký tự vô hình, chưa chuẩn hoá NFC, và dạng domain literal.
- **Lỗi body quá lớn** đang trả thông điệp tiếng Anh của connect (HTTP 429). Cần đổi sang thông điệp tiếng Việt trong `apperr`.
- **Thông điệp lỗi nằm ngoài `apperr`:** `msgNoSession`, `msgAlreadyVerified`, `msgName`, `msgAvatar`.
- **Rate limit `login:email`** đếm cả lần đăng nhập thành công, nên có thể bị lợi dụng để khoá đăng nhập của người khác. Cần xem lại bảng luật.
- **Rate limit khi Redis treo:** cần timeout ngắn (khoảng 200 ms) để fail-open diễn ra nhanh, và giới hạn tần suất ghi log cảnh báo.
- **Gửi email:** chuyển sang bất đồng bộ với `context.WithoutCancel` để tránh mất thư và chống dò tài khoản qua thời gian phản hồi.
- **Log:** bỏ địa chỉ email (dữ liệu cá nhân) khỏi log khi gửi thư lỗi và khi bootstrap admin.
- **WebSocket:** chưa giới hạn số kết nối cho mỗi người dùng (đề xuất khoảng 10, quá thì đóng kết nối cũ nhất).
- **Phiên:** đăng ký hoặc đăng nhập khi đang có phiên thì phiên cũ bị bỏ mồ côi. Chưa có job dọn `sessions` và `email_tokens` đã hết hạn.
- **Cấu hình:** `PUBLIC_ORIGINS` cần chuẩn hoá (chữ thường, bỏ `/` cuối); `PUBLIC_URL` cần kiểm tra là URL http(s) tuyệt đối.
- **Origin:** request GET cùng origin có cookie đang bị trả 403. Phải xử lý trước khi làm callback OAuth (giai đoạn 5).

## Có thể làm bất cứ lúc nào (độ bền, chất lượng test)
- **argon2:**
  - chưa giới hạn trên cho các tham số m/t/p/keylen;
  - parse PHC còn lỏng;
  - sentinel error chưa export;
  - slot của semaphore chưa nhả bằng `defer`.
- **`UpdateProfile`:** đang đọc rồi ghi lại cả dòng nên có thể ghi đè chỉnh sửa đồng thời. Nên đổi thành một câu `UPDATE … COALESCE`. User đã bị xoá đang trả lỗi `Internal`.
- **CLI admin:**
  - bước tạo và bước xác minh email chưa nằm trong một transaction;
  - flag báo lỗi hai lần, `-h` thoát mã 1;
  - thông báo trộn tiếng Anh và tiếng Việt;
  - nhập mật khẩu qua stdin bị hiện ra màn hình.
- **Hub realtime:**
  - client treo hẳn không nhận được mã 1013;
  - ack subscribe chỉ khớp theo tên kênh;
  - nâng cấp WebSocket thất bại vẫn làm mất vé;
  - `Unsubscribe` chưa có deadline;
  - Lua chưa dùng hash tag (sẽ lỗi nếu chuyển sang Redis Cluster).
- **testenv:**
  - pub/sub không được cô lập theo DB Redis;
  - thiếu timeout khi khởi động container;
  - các nhánh `Fatalf` sớm làm rò DB test.
- **Test còn thiếu:**
  - hết hạn token email;
  - dùng chéo token khác mục đích;
  - khoá có thời hạn;
  - IPv6 nhiều header trong `ClientIP`;
  - `NewSessions(q, nil)`;
  - các service còn lại vẫn trả `Unimplemented`;
  - `cmd/api/admin.go`.
- **SMTP:**
  - đang gửi `EHLO localhost`;
  - chưa hỗ trợ TLS trực tiếp qua cổng 465;
  - image Mailpit chưa ghim phiên bản;
  - có `SMTP_USERNAME` mà thiếu mật khẩu vẫn được chấp nhận.
- **Đóng server:** comment về thứ tự tắt đang sai sự thật; nhánh lỗi bỏ qua bước dọn dẹp có thứ tự.
- **Catalog test:** thư mục asset đặt sai cấu trúc (không có `vN`, hoặc `V1`) đang bị bỏ qua mà không báo.
