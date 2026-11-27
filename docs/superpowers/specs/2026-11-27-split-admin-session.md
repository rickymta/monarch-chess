# Tách phiên đăng nhập admin và web

Ngày: 2026-11-27. Branch `feature/quandh/split_admin_session`.

## Vấn đề

App web (`/`, dev :5173) và app admin (`/admin`, dev :5174) cùng host, cùng gọi RPC ở gốc `/monarch.v1.*` và cùng dùng cookie `monarch_session`. Đăng nhập hoặc đăng xuất ở app này cũng đổi phiên ở app kia. Chủ dự án không thể mở admin bằng tài khoản A và chơi thử bằng tài khoản B trên cùng trình duyệt.

## Ràng buộc kiến trúc

- RPC nằm ở gốc, không có tiền tố `/admin`. Vì vậy không dùng được `Path=/admin` cho cookie, vì trình duyệt sẽ không gửi cookie đó kèm RPC.
- Dev: hai port cùng host `localhost`. Cookie không tách theo port, nên chỉ tách được bằng tên cookie.
- Mọi request từ cùng trình duyệt sẽ mang cả hai cookie. Server phải biết request đến từ app nào để chọn đúng cookie.

## Thiết kế

### Phạm vi phiên (scope)

- Bảng `sessions` thêm cột `scope text NOT NULL DEFAULT 'player'`, với `CHECK (scope IN ('player','admin'))` (migration `00010_session_scope.sql`).
  - Phiên cũ trở thành `player`. Người đang đăng nhập admin phải đăng nhập lại một lần.
- `principal.Scope` (`player` | `admin`) được lưu vào `Principal.Scope`.

### Cookie

| Scope | Tên cookie | Thuộc tính |
|---|---|---|
| player | `monarch_session` (giữ nguyên) | Path=/, HttpOnly, SameSite=Lax, Secure theo `COOKIE_SECURE`, TTL trượt 30 ngày |
| admin | `monarch_admin_session` | giống hệt, chỉ khác tên |

### Chọn scope cho mỗi request

Hàm `auth.RequestScope(procedure, header)` được interceptor và AuthService dùng chung:

1. Procedure `/monarch.v1.Admin*` luôn có scope `admin`.
2. Các procedure còn lại có scope `admin` khi header `X-Monarch-Scope: admin` có mặt. Transport của app admin gắn header này vào mọi request.
3. Mọi trường hợp khác có scope `player`.

Sau đó interceptor xử lý như sau:

- Token lấy từ `Authorization: Bearer` (client native/smoke). Không có Bearer thì lấy từ cookie đúng tên của scope. Cookie của scope kia bị bỏ qua.
- Phiên tìm được phải có `scope` khớp với scope của request. Nếu lệch, phiên bị coi như không hợp lệ: procedure public chạy như khách, procedure khác trả `Unauthenticated`.
- Phiên admin chỉ được dùng cho:
  - các RPC `Admin*`;
  - danh sách cho phép `AdminScopeProcedures`: `AuthService.Login`, `AuthService.Logout`, `AccountService.GetMe`, `RealtimeService.IssueTicket`, `SystemService.GetSystemStatus`.
  - Gọi procedure khác với scope admin: procedure public chạy như khách, procedure khác trả `Unauthenticated`.
- Làm mới cookie trượt, `OriginGuard` và kiểm tra `Set-Cookie` đã có đều theo tên cookie của scope. `OriginGuard` nhận diện cả hai tên cookie.

**Quyết định 1: RPC admin không chấp nhận phiên người chơi.** Cookie `monarch_session` không bao giờ được đọc cho `Admin*`. Bearer token của phiên `player` gọi `Admin*` nhận `Unauthenticated`.

### Đăng nhập, đăng xuất

- `Login` với scope `admin` (header `X-Monarch-Scope: admin`):
  - Kiểm mật khẩu, tài khoản đã xoá và lệnh khoá như cũ.
  - Sau đó yêu cầu role `moderator` hoặc `admin`. Role khác nhận `PermissionDenied` với thông báo `MsgStaffOnly`.
  - Tạo phiên `admin` và đặt cookie `monarch_admin_session`. Client native vẫn nhận `session_token`.
- `Login` với scope `player`: không đổi, chỉ đặt `monarch_session`.
- `Register` luôn tạo phiên `player` và bỏ qua header.
- `Logout`:
  - Thu hồi phiên của principal, tức phiên đúng scope.
  - Ngắt socket của phiên đó.
  - Chỉ xoá cookie của scope request. Cookie của app kia giữ nguyên.

### Realtime

- `IssueTicket` dùng principal theo scope của request. App admin gửi header nên nhận vé gắn phiên admin.
- Vé Redis lưu `userID:sessionID:scope`. Vé cũ dạng hai phần được coi là `player`.
- `Tickets.Issue`: scope rỗng được chuẩn hoá thành `player`, scope lạ bị từ chối ngay.
- Bắt tay `/ws` kiểm như sau, cho cả hai scope:
  - phiên còn hiệu lực **và có đúng scope ghi trong vé** (lệch → 401);
  - tài khoản không bị khoá.
- `TopicLookup.UserTopics(ctx, userID, scope)`:
  - scope `player`: các topic người chơi như cũ (ván đang chơi...). **Không** còn topic `admin`, kể cả khi người dùng là staff.
  - scope `admin`: topic `admin`, và chỉ khi role hiện tại là `moderator` hoặc `admin`. Không kèm topic ván cờ.
- Mọi socket vẫn nhận `user:<id>` và `system`.
- Socket scope `admin`:
  - không tính vào presence người chơi, nên mở console không làm người dùng "online" và không che việc rời ván;
  - không bị `JoinTopic` cho vào topic ván cờ;
  - vẫn nằm trong danh sách conn của user, nên `DisconnectUser` ngắt được.
- Interceptor `admin/authz.go` kiểm thêm `Principal.Scope == admin` để phòng thủ nhiều lớp: lệch thì trả `Unauthenticated`.

**Quyết định 2: app admin nhận realtime (topic `admin`, dashboard live) qua phiên admin.** Socket của app web không bao giờ nhận topic `admin`.

### Thu hồi phiên

- Khoá tài khoản (`BanUser`), xoá mềm (`DeleteUser`), `RevokeUserSessions` và `ResetPassword` vẫn thu hồi theo `user_id`, nên **thu hồi cả hai scope**. Sau đó các hàm này ngắt mọi socket của user.
  - Có test khẳng định điều này cho cả phiên admin lẫn phiên player.
- `Logout` và `RevokeSession` chỉ thu hồi một phiên.
- Đổi role (`SetUserRole`) vẫn ngắt socket. Role được đọc lại từ DB mỗi request, nên staff bị hạ xuống player mất quyền `Admin*` và topic `admin` ngay, dù phiên admin còn hiệu lực.

### Frontend

- `createMonarchTransport({ scope: "admin" })` trong `packages/api` gắn header `X-Monarch-Scope: admin` qua interceptor. App web gọi không có tham số nên không gửi header.
- App admin dùng transport đó cho mọi RPC, kể cả `issueTicket` của socket admin.
- Màn đăng nhập admin hiển thị thông báo `PermissionDenied` (tài khoản không phải staff).
- Caddy và proxy Vite không cần đổi: cùng origin, header và cookie được chuyển tiếp nguyên vẹn, CSP không ảnh hưởng.

## Kiểm thử

- Go (testenv, DB thật):
  - chọn scope và cookie;
  - lệch scope;
  - danh sách cho phép;
  - đăng nhập admin bởi player bị từ chối;
  - logout chỉ xoá đúng cookie;
  - `OriginGuard` với cookie admin;
  - topic theo scope;
  - ban/xoá/revoke thu hồi cả hai scope;
  - cùng một cookie jar đăng nhập admin bằng A và web bằng B, `GetMe` mỗi bên trả đúng người.
- Smoke:
  - `TestSmokeAdmin` / `TestAdminRole` đăng nhập với scope admin;
  - thêm `TestSmokeSplitSessions` dùng cookie jar thật và Origin.
- Frontend: transport gắn header, màn login admin hiển thị lỗi staff-only.

## Migration

- `00010_session_scope.sql`.
- Bản Down thu hồi các phiên `admin` còn hiệu lực trước khi xoá cột. Nếu không, sau rollback chúng sẽ trở thành phiên người chơi.

## Giới hạn

Tách phiên giải quyết việc quản lý và chơi thử bị lẫn vào nhau. Nó **không** phải ranh giới bảo mật giữa hai app:
- hai app cùng origin, nên một lỗi XSS ở app web vẫn gửi được request mang cookie admin;
- trước thay đổi này cũng vậy.

## Câu hỏi mở

- Có nên ghi audit cho mỗi lần đăng nhập admin (thành công, và bị từ chối vì không phải staff) không?

- Phiên admin có nên có TTL ngắn hơn (ví dụ 12 giờ) không? Hiện giữ 30 ngày trượt như player.
- Màn "phiên đăng nhập" của web liệt kê cả phiên admin, nhưng chưa có nhãn scope trong proto `Session`.
