# Giai đoạn 1: Nền móng backend. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tài khoản chạy thật end-to-end trên stack dev:
- đăng ký, xác minh email qua Mailpit, đăng nhập, quên mật khẩu, quản lý phiên, `GetMe`;
- WebSocket nhận `Hello` và sự kiện `user:{id}`, kể cả khi publish và kết nối nằm ở hai instance khác nhau;
- có rate limit và lệnh tạo admin đầu tiên.

**Architecture:**
- Mở rộng bộ khung đã có (`backend-go/internal/server` mount Connect handlers). Từng domain package (`auth`, `account`, `realtime`, `ratelimit`) cài đặt handler sinh từ proto.
- Postgres truy cập qua sqlc (`internal/store`). Redis dùng cho vé WebSocket, pub/sub, presence, rate limit.
- Integration test chạy Postgres và Redis thật qua testcontainers, gọi API bằng client Connect thật.

**Tech Stack:**
- Go 1.27, connect-go, pgx/v5 + sqlc, goose, go-redis v9, `github.com/coder/websocket`;
- `github.com/google/uuid` (UUIDv7), `golang.org/x/crypto/argon2`;
- `buf.build/go/protovalidate` + `connectrpc.com/validate`;
- testcontainers-go (modules postgres, redis).

**Spec:**
- `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`, các mục 8.1–8.4, 8.9, 8.10 (phần tài khoản), 11 (dev);
- quy ước khung: `docs/superpowers/plans/2026-11-26-scaffold-contract.md`;
- lộ trình: `docs/superpowers/plans/2026-11-26-monarch-go-platform-roadmap.md`.

## Global Constraints

- Code nằm ở thư mục gốc của repo, trên branch `feature/quandh/monarch_go_platform`. Không tạo worktree. Không push. Không sửa code cũ (`backend/`, `dist/`, `drizzle/`, `scripts/`, `package.json`, `.openai/`).
- Text hiển thị cho người dùng bằng tiếng Việt. Code và comment bằng tiếng Anh.
- **Chiều dữ liệu:** client gửi lệnh qua Connect (HTTP/gRPC); WebSocket chỉ để server đẩy về. Client gửi khung dữ liệu qua WebSocket thì server đóng kết nối với mã **1008**.
- Mọi thời điểm lưu bằng `timestamptz` UTC. ID dùng **UUIDv7**, sinh trong Go.
- Mật khẩu băm bằng **argon2id**. Token phiên và token email là 32 byte ngẫu nhiên, mã hoá base64url; DB chỉ lưu **SHA-256** của token.
- **Cookie phiên:** tên `monarch_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` theo `COOKIE_SECURE`, sống **30 ngày** và gia hạn trượt (sliding).
- **Vé WebSocket:** dùng 1 lần, hạn **30 giây**.
- **Presence:** khoá Redis có TTL **15 giây**, làm mới mỗi **5 giây**.
- **Token email:** xác minh hạn **24 giờ**, đặt lại mật khẩu hạn **1 giờ**, mỗi token chỉ dùng 1 lần.
- Lỗi trả bằng mã Connect kèm thông điệp tiếng Việt, lấy từ `internal/apperr`. Không lộ lỗi nội bộ ra client.
- `make gen` phải idempotent: chạy xong thì `git diff --exit-code` sạch.
- Test cần Docker gắn `if testing.Short() { t.Skip(...) }`. `make test` chạy đầy đủ.

## Review Focus

1. **Biến thể email:** `" Quan@Example.COM "` khi đăng ký và `"quan@example.com"` khi đăng nhập phải là cùng một tài khoản. → `TestRegisterLoginEmailVariants` (Task 7)
2. **Đăng ký đồng thời:** hai request trùng email hoặc trùng tên hiển thị chạy song song thì đúng 1 thành công, bên kia nhận `AlreadyExists`, không phải `Internal`. → `TestRegisterConcurrentDuplicate` (Task 7)
3. **Dùng lại token:** token xác minh hoặc đặt lại mật khẩu dùng lần 2 bị từ chối. Sau khi đặt lại mật khẩu, cookie cũ hết hiệu lực. → `TestResetPasswordRevokesSessionsAndTokenSingleUse` (Task 7)
4. **Request có cookie từ Origin lạ, hoặc thiếu Origin,** bị chặn. Request dùng Bearer không có Origin (client gRPC native) vẫn qua. → `TestOriginGuard` (Task 5)
5. **Client WebSocket ngừng đọc:** không được làm nghẽn việc phát sự kiện cho các client khác. Kết nối chậm bị đóng khi hàng đợi gửi đầy. → `TestSlowConsumerDoesNotBlockOthers` (Task 10)

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `backend-go/tools.mod`, `tools.sum` | Công cụ dev (buf, sqlc, air), tách khỏi `go.mod` của ứng dụng |
| `buf.yaml`, `buf.lock` | Thêm dep `buf.build/bufbuild/protovalidate` |
| `proto/monarch/v1/{auth,account,realtime}.proto` | Ràng buộc protovalidate; RPC `ResendVerificationEmail` |
| `backend-go/db/migrations/00003_accounts.sql` | Bảng `users`, `sessions`, `email_tokens` |
| `backend-go/db/queries/{users,sessions,email_tokens}.sql` | Truy vấn sqlc |
| `backend-go/internal/testenv/` | Postgres + Redis qua testcontainers, mỗi test một DB sạch |
| `backend-go/internal/apperr/` | Mã lỗi và thông điệp tiếng Việt; ánh xạ lỗi unique của Postgres |
| `backend-go/internal/auth/` | Mật khẩu, token, phiên, interceptor, chặn Origin, cookie, `AuthService` |
| `backend-go/internal/account/` | Chuẩn hoá và kiểm tra input, `AccountService` |
| `backend-go/internal/platform/mail/` | `Sender`, SMTP, mẫu email, `Fake` |
| `backend-go/internal/ratelimit/` | GCRA trên Redis, interceptor, lấy IP client |
| `backend-go/internal/realtime/` | Vé, bus pub/sub, hub WebSocket, presence, `RealtimeService` |
| `backend-go/internal/admin/bootstrap.go` | Tạo và nâng quyền admin (CLI + biến môi trường) |
| `backend-go/internal/server/server.go` | Ghép handler, interceptor, chặn Origin, `/ws` |
| `backend-go/internal/config/config.go` | Thêm `PUBLIC_URL`, `TRUSTED_PROXIES` |
| `backend-go/cmd/api/main.go` | Lệnh con `serve` (mặc định), `admin create`, `admin promote` |
| `backend-go/internal/smoke/smoke_test.go` | Smoke test (build tag `smoke`) chạy với stack dev |
| `deploy/compose*.yaml`, `deploy/.env.example` | Biến môi trường mới |

---

### Task 1: Dọn toolchain: tách công cụ, dùng protobuf bản stable, thêm protovalidate

**Files:**
- Create: `backend-go/tools.mod`, `backend-go/tools.sum`
- Modify: `backend-go/go.mod` (bỏ `tool` của buf, sqlc, air; giữ `protoc-gen-go` và `protoc-gen-connect-go` để khớp phiên bản runtime), `Makefile`, `buf.yaml`, `buf.gen.go.yaml`
- Create: `buf.lock`

**Interfaces:**
- Produces: `make gen-go`, `make gen-ts`, `make lint-proto`, `make tidy`. Mọi target dùng `go tool -modfile=tools.mod <tool>` (chạy trong `backend-go/`) cho buf, sqlc, air. `protoc-gen-go` và `protoc-gen-connect-go` chạy bằng `go tool` của `go.mod`.

- [ ] **Step 1:** Tạo `tools.mod` (module `monarch/backend/tools`, go 1.27) gồm `tool` cho `github.com/bufbuild/buf/cmd/buf`, `github.com/sqlc-dev/sqlc/cmd/sqlc`, `github.com/air-verse/air`. Gỡ 3 công cụ đó khỏi `go.mod`. Hạ `google.golang.org/protobuf` về bản stable mới nhất (`v1.36.12`) và chạy `go mod tidy`.
- [ ] **Step 2:** Cập nhật `Makefile`, `deploy/docker/api.dev.Dockerfile` (`go tool -modfile=tools.mod air -c .air.toml`) và comment trong `buf.gen.*.yaml` sang lệnh mới. Thêm target `lint-proto` chạy `buf lint` và `buf format -d --exit-code`.
- [ ] **Step 3:** Thêm vào `buf.yaml`: `deps: [buf.build/bufbuild/protovalidate]`, rồi chạy `buf dep update` để tạo `buf.lock` và commit file này.
- [ ] **Step 4:** Kiểm tra tính idempotent.
  Run: `make gen && git status --porcelain backend-go/gen frontend/packages/api/src/gen`
  Expected: không có dòng nào (gen ra giống hệt bản đã commit).
- [ ] **Step 5:** Kiểm tra protobuf đã về bản stable.
  Run: `cd backend-go && go build ./... && go test -short ./... && grep 'google.golang.org/protobuf' go.mod`
  Expected: build và test qua; dòng protobuf là `v1.36.12`, không phải `-rc`.
- [ ] **Step 6: Commit** `build: tách công cụ dev sang tools.mod, protobuf stable, thêm protovalidate`

---

### Task 2: Schema tài khoản, truy vấn sqlc, môi trường test

**Files:**
- Create: `backend-go/db/migrations/00003_accounts.sql`
- Create: `backend-go/db/queries/users.sql`, `sessions.sql`, `email_tokens.sql`
- Delete: `backend-go/db/queries/placeholder.sql`
- Create: `backend-go/internal/testenv/testenv.go`, `backend-go/internal/testenv/testenv_test.go`
- Regenerate: `backend-go/internal/store/`

**Schema** (cột `NOT NULL` trừ khi ghi chú "null"):

| Bảng | Cột |
|---|---|
| `users` | `id uuid PK`, `email citext UNIQUE`, `password_hash text` (null: tài khoản chỉ dùng Google, giai đoạn 5), `display_name citext UNIQUE`, `role text DEFAULT 'player' CHECK (role IN ('player','moderator','admin'))`, `avatar text DEFAULT 'pawn'`, `points bigint DEFAULT 0`, `loadout_pieces3d text REFERENCES catalog_items(id)` (null), `loadout_pieces2d text REFERENCES catalog_items(id)` (null), `loadout_board text REFERENCES catalog_items(id)` (null; với cả ba cột loadout, null nghĩa là dùng mẫu `is_default` của nhóm tương ứng), `email_verified_at timestamptz` (null), `banned_until timestamptz` (null; `'infinity'` = khoá vĩnh viễn), `ban_reason text` (null), `created_at`, `updated_at timestamptz DEFAULT now()` |
| `sessions` | `id uuid PK`, `user_id uuid REFERENCES users ON DELETE CASCADE`, `token_hash bytea UNIQUE`, `user_agent text DEFAULT ''`, `ip inet` (null), `created_at`, `last_seen_at`, `expires_at timestamptz`, `revoked_at timestamptz` (null). Index `(user_id)` |
| `email_tokens` | `token_hash bytea PK`, `user_id uuid REFERENCES users ON DELETE CASCADE`, `purpose text CHECK (purpose IN ('verify_email','reset_password'))`, `expires_at`, `used_at` (null), `created_at`. Index `(user_id, purpose)` |

Tên constraint cố định để `apperr` nhận ra: `users_email_key`, `users_display_name_key`.

Migration `00002_asset_catalog.sql` (bảng `catalog_items`, `asset_versions`) và lệnh `migrate seed` (`db/assetseed/`) **đã có sẵn do chủ dự án viết**. Giai đoạn này không sửa chúng; migration tài khoản mang số **00003**. Mỗi người có 3 nhóm loadout độc lập (`pieces3d`, `pieces2d`, `boards`), nên message `Loadout` trong proto sẽ được đổi ở giai đoạn 2 cùng với `SetLoadout`.

**Interfaces:**
- Produces, các query sqlc (tên chính xác):
  - **users:** `CreateUser`, `GetUserByID`, `GetUserByEmail`, `UpdateUserProfile(id, display_name, avatar)`, `SetUserPassword(id, password_hash)`, `MarkEmailVerified(id, at)`, `SetUserRole(id, role)`, `CountAdmins`;
  - **sessions:** `CreateSession`, `GetSessionByTokenHash` (JOIN `users` để lấy `role`, `banned_until`, `ban_reason`), `TouchSession(id, last_seen_at, expires_at)`, `RevokeSession(id, user_id, at)`, `RevokeUserSessions(user_id, at, except_id)` (`except_id` null được), `ListActiveSessions(user_id, now)`;
  - **email_tokens:** `CreateEmailToken`, `ConsumeEmailToken(token_hash, purpose, now)`, chỉ trả về dòng khi chưa dùng và còn hạn, dùng `UPDATE … SET used_at = now WHERE used_at IS NULL AND expires_at > now RETURNING user_id`; `InvalidateEmailTokens(user_id, purpose, at)`.
- Produces: `testenv.New(t *testing.T) *Env`, trong đó `Env{Pool *pgxpool.Pool; Queries *store.Queries; Redis *redis.Client}`. Template DB chạy cả migration lẫn `assetseed` để test sau này có sẵn catalog.
  - Mỗi package dùng chung 1 cặp container Postgres + Redis (khởi động lazy bằng `sync.Once`).
  - Mỗi lần gọi `New` tạo DB mới bằng `CREATE DATABASE … TEMPLATE monarch_tpl`, với `monarch_tpl` đã chạy migration một lần.
  - Redis dùng `FLUSHDB` trên DB index riêng cho từng test.
  - Dọn dẹp bằng `t.Cleanup`.

- [ ] **Step 1: Viết test lỗi trước** trong `testenv_test.go`:
  - `TestMigrationsUpDownUp`: chạy `goose` up → down-to 0 → up trên một DB mới, không lỗi.
  - `TestUserRoundTrip`:
    1. `CreateUser` với email `a@b.vn`;
    2. `GetUserByEmail("A@B.VN")` trả về đúng id (nhờ citext);
    3. `CreateUser` trùng email trả lỗi pg `23505`, constraint `users_email_key`.
- [ ] **Step 2:** Run `cd backend-go && go test ./internal/testenv/ -run 'TestMigrationsUpDownUp|TestUserRoundTrip' -v`. Expected: FAIL (package hoặc query chưa có).
- [ ] **Step 3:** Viết migration, các file query, `testenv.go`, rồi chạy `make gen-go`.
- [ ] **Step 4:** Chạy lại lệnh ở Step 2. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): schema tài khoản, truy vấn sqlc, testenv`

---

### Task 3: Băm mật khẩu và token

**Files:**
- Create: `backend-go/internal/auth/password.go`, `token.go`, `password_test.go`, `token_test.go`

**Interfaces:**
- Produces:
  - `auth.HashPassword(pw string) (string, error)`: chuỗi PHC `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`, salt 16 byte, key 32 byte.
  - `auth.CheckPassword(encoded, pw string) (bool, error)`: so sánh constant-time; tham số đọc từ chuỗi PHC.
  - `auth.DummyCheck(pw string)`: chạy một lần băm giả với cùng tham số, để đăng nhập bằng email không tồn tại tốn thời gian như sai mật khẩu.
  - `auth.NewToken() (raw string, hash []byte, err error)`: 32 byte từ `crypto/rand`, base64url không padding.
  - `auth.HashToken(raw string) []byte`: SHA-256.

- [ ] **Step 1: Viết test lỗi trước:**
  - `TestHashAndCheck`: đúng mật khẩu → `true`; sai → `false`; hai lần băm cùng một mật khẩu cho hai chuỗi khác nhau.
  - `TestCheckRejectsMalformed`: chuỗi `"plain"` → error.
  - `TestTokenHash`: `HashToken(raw)` bằng `hash` mà `NewToken` trả về; `len(raw) == 43`.
- [ ] **Step 2:** Run `go test ./internal/auth/ -run 'TestHash|TestCheck|TestToken' -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt các hàm.
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): băm mật khẩu argon2id và token phiên`

---

### Task 4: Kiểm tra input, thông điệp lỗi, protovalidate

**Files:**
- Create: `backend-go/internal/apperr/apperr.go`, `apperr_test.go`
- Create: `backend-go/internal/account/normalize.go`, `normalize_test.go`
- Modify: `proto/monarch/v1/auth.proto`, `account.proto` (gắn `buf.validate.field`)
- Modify: `backend-go/internal/server/server.go` (thêm `validate.NewInterceptor()` vào chuỗi interceptor)

**Quy tắc chuẩn hoá** (cố định):
- **Email:** cắt khoảng trắng hai đầu, chuyển chữ thường, phải parse được bằng `net/mail.ParseAddress` và đúng dạng `local@domain` không kèm tên. Tối đa 254 ký tự. Domain phải có dấu chấm.
- **Mật khẩu:** 8–128 rune, không được chỉ toàn khoảng trắng. Không cắt khoảng trắng.
- **Tên hiển thị:**
  - xử lý: chuẩn hoá Unicode NFC, cắt khoảng trắng, gộp nhiều khoảng trắng liền nhau thành một;
  - độ dài sau xử lý: 3–20 rune;
  - ký tự cho phép: chữ cái Unicode (kể cả tiếng Việt có dấu), chữ số, dấu cách, `_`, `-`, `.`;
  - từ chối: ký tự điều khiển, ký tự zero-width, emoji.
- **Avatar:** thuộc `account.Avatars = []string{"pawn","knight","bishop","rook","queen","king"}`.

**Protovalidate** chỉ chặn giới hạn thô: email ≤ 254, mật khẩu ≤ 128, tên ≤ 64, token ≤ 128. Phần chuẩn hoá do Go đảm nhận.

**Interfaces:**
- Produces, trong `apperr`:
  - `apperr.New(code connect.Code, msg string) *connect.Error`, cùng các hằng thông điệp:
    - `MsgEmailTaken = "Email này đã được đăng ký."`
    - `MsgNameTaken = "Tên hiển thị đã có người dùng."`
    - `MsgBadCredentials = "Email hoặc mật khẩu không đúng."`
    - `MsgLoginRequired = "Bạn cần đăng nhập."`
    - `MsgBadLink = "Liên kết đã hết hạn hoặc không hợp lệ."`
    - `MsgBadOrigin = "Nguồn yêu cầu không hợp lệ."`
    - `MsgInternal = "Máy chủ chưa thể xử lý yêu cầu. Vui lòng thử lại."`
  - `apperr.Banned(until time.Time, reason string) *connect.Error`: `PermissionDenied` với nội dung `"Tài khoản đã bị khoá đến 02/01/2027 15:04 (giờ Việt Nam). Lý do: …"`, hoặc `"…bị khoá vĩnh viễn. Lý do: …"` khi `until` là infinity. Giờ hiển thị theo `Asia/Ho_Chi_Minh`.
  - `apperr.RateLimited(retry time.Duration) *connect.Error`: `ResourceExhausted` với nội dung `"Bạn thao tác quá nhanh. Vui lòng thử lại sau N giây."` (N làm tròn lên, tối thiểu 1).
  - `apperr.FromDB(err error) error`: lỗi `23505` với `users_email_key` → `AlreadyExists`/`MsgEmailTaken`; với `users_display_name_key` → `AlreadyExists`/`MsgNameTaken`; lỗi khác → `Internal`/`MsgInternal` (lỗi gốc chỉ ghi log).
- Produces, trong `account`:
  - `account.NormalizeEmail(string) (string, error)`
  - `account.ValidatePassword(string) error`
  - `account.NormalizeDisplayName(string) (string, error)`
  - `account.Avatars`

  Mọi error trả về là `*connect.Error` mã `InvalidArgument`, với thông điệp riêng cho từng trường: `"Email không hợp lệ."`, `"Mật khẩu cần từ 8 đến 128 ký tự."`, `"Tên hiển thị cần 3–20 ký tự: chữ, số, dấu cách, _ - ."`, `"Ảnh đại diện không hợp lệ."`.

- [ ] **Step 1: Viết test bảng (table test) lỗi trước:**
  - `TestNormalizeEmail`: `" Quan@Example.COM "` → `"quan@example.com"`. Lỗi với: `"a"`, `"Tên <a@b.vn>"`, `"a@b"`, chuỗi 255 ký tự.
  - `TestNormalizeDisplayName`: `"  Vua   Cờ  "` → `"Vua Cờ"`; `"Hậu_01"` hợp lệ. Lỗi với: `"ab"`, `"a​bc"`, `"tên\u0007x"`, `"👑king"`, 21 rune.
  - `TestValidatePassword`: lỗi với `"1234567"` và `"        "` (8 dấu cách); hợp lệ với `"mật khẩu"`.
  - `TestFromDB`: pgconn `23505` với `users_email_key` → code `AlreadyExists`, message `MsgEmailTaken`.
  - `TestBannedMessage`: `until = 2027-01-02T08:04:00Z` → nội dung chứa `"02/01/2027 15:04"`.
- [ ] **Step 2:** Run `go test ./internal/account/ ./internal/apperr/ -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt. Gắn annotation protovalidate vào proto, chạy `make gen`, thêm validate interceptor.
- [ ] **Step 4:** Chạy lại Step 2 và `go test -short ./internal/server/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(account): chuẩn hoá input, thông điệp lỗi, protovalidate`

---

### Task 5: Phiên, interceptor xác thực, chặn Origin

**Files:**
- Create: `backend-go/internal/auth/context.go`, `sessions.go`, `cookie.go`, `interceptor.go`, `origin.go`
- Create: `backend-go/internal/auth/sessions_test.go`, `interceptor_test.go`, `origin_test.go`

**Interfaces:**
- Produces, các kiểu nền:
  - `type auth.Role string` với các hằng `RolePlayer`, `RoleModerator`, `RoleAdmin`.
  - `type auth.Principal struct{ UserID, SessionID uuid.UUID; Role Role }`, kèm `auth.WithPrincipal(ctx, Principal) context.Context` và `auth.PrincipalFrom(ctx) (Principal, bool)`.
- Produces, `auth.NewSessions(q *store.Queries, now func() time.Time) *Sessions` với các method:
  - `Create(ctx, userID uuid.UUID, userAgent, ip string) (raw string, sessionID uuid.UUID, err error)`
  - `Authenticate(ctx, raw string) (Principal, error)`: trả `ErrNoSession` khi không có, đã thu hồi hoặc hết hạn; trả `*BanError{Until time.Time; Reason string}` khi `banned_until > now`. Gọi `TouchSession` tối đa 5 phút một lần, mỗi lần đặt `expires_at = now + 30d`.
  - `Revoke(ctx, userID, sessionID uuid.UUID) error`
  - `RevokeAll(ctx, userID uuid.UUID, except *uuid.UUID) error`
  - `List(ctx, userID uuid.UUID) ([]store.Session, error)`
- Produces, cookie:
  - `auth.CookieName = "monarch_session"`
  - `auth.SessionCookie(raw string, secure bool) *http.Cookie` (Max-Age 30 ngày)
  - `auth.ClearSessionCookie(secure bool) *http.Cookie`
- Produces, `auth.NewInterceptor(s *Sessions, public map[string]bool) connect.Interceptor`:
  - lấy token từ cookie `monarch_session`, hoặc từ header `Authorization: Bearer <token>`;
  - procedure nằm trong `public` thì không bắt buộc đăng nhập, nhưng có token hợp lệ vẫn gắn Principal vào context;
  - procedure không public mà thiếu hoặc sai token → `Unauthenticated`/`MsgLoginRequired`;
  - bị khoá → `apperr.Banned`.
- Produces, `auth.PublicProcedures`: tập gồm `Register`, `Login`, `VerifyEmail`, `RequestPasswordReset`, `ResetPassword`, `StartGoogleLogin`, `CompleteGoogleLogin` (thuộc AuthService) và `GetPublicProfile` (thuộc AccountService). Dùng hằng `monarchv1connect.*Procedure`.
- Produces, `auth.OriginGuard(allowed []string, next http.Handler) http.Handler`:
  - request có header `Cookie` chứa `monarch_session` thì bắt buộc có `Origin` nằm trong `allowed`, nếu không thì trả HTTP 403 với body JSON lỗi Connect `{"code":"permission_denied","message":MsgBadOrigin}`;
  - request không có cookie phiên thì cho qua.

- [ ] **Step 1: Viết test lỗi trước:**
  - `TestSessionLifecycle` (testenv):
    1. tạo phiên → `Authenticate` ra đúng user;
    2. tiến `now` thêm 31 ngày → `ErrNoSession`;
    3. tạo phiên mới rồi `Revoke` → `ErrNoSession`.
  - `TestSessionSlidingTouch`: `Authenticate` ở ngày 0, rồi ngày 20, ngày 45 → cả ba lần đều hợp lệ (mỗi lần touch đẩy hạn thêm 30 ngày).
  - `TestAuthenticateBanned`: `banned_until = now + 1h` → `*BanError`.
  - `TestInterceptor`, dùng `GetMe` làm procedure riêng tư:
    - không token → `CodeUnauthenticated`;
    - có Bearer hợp lệ → handler nhận được Principal;
    - procedure public, không token → handler vẫn chạy.
  - `TestOriginGuard`:
    - cookie + Origin hợp lệ → 200;
    - cookie + Origin lạ → 403;
    - cookie + không Origin → 403;
    - Bearer + không Origin → 200;
    - không gì cả → 200.
- [ ] **Step 2:** Run `go test ./internal/auth/ -run 'TestSession|TestAuthenticate|TestInterceptor|TestOriginGuard' -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): phiên, interceptor xác thực, chặn Origin`

---

### Task 6: Gửi email

**Files:**
- Create: `backend-go/internal/platform/mail/mail.go`, `smtp.go`, `templates.go`, `fake.go`, `mail_test.go`
- Modify: `backend-go/internal/config/config.go` (+ test): thêm `PublicURL` từ `PUBLIC_URL`, mặc định `http://localhost:5173`, không có `/` ở cuối
- Modify: `deploy/compose.dev.yaml`, `deploy/compose.yaml` (`PUBLIC_URL: https://${DOMAIN}`), `deploy/.env.example`

**Interfaces:**
- Produces:
  - `mail.Message{To, Subject, Text, HTML string}`
  - `mail.Sender` interface `{ Send(ctx context.Context, m Message) error }`
  - `mail.NewSMTP(addr, from string) Sender`: dùng `net/smtp`; dùng STARTTLS khi server hỗ trợ; timeout 10 giây.
  - `mail.Fake{}` với method `Sent() []Message`, an toàn khi gọi đồng thời.
  - `mail.VerifyEmail(displayName, link string) Message`: tiêu đề `"Xác minh email Monarch"`.
  - `mail.ResetPassword(displayName, link string) Message`: tiêu đề `"Đặt lại mật khẩu Monarch"`.
- Link xây từ `PublicURL`: `{PublicURL}/xac-minh-email?token=…` và `{PublicURL}/dat-lai-mat-khau?token=…`. Các trang này sẽ có ở giai đoạn 6; giai đoạn này token được dùng qua RPC.

- [ ] **Step 1: Viết test lỗi trước:**
  - `TestTemplatesContainLink`: cả phần Text lẫn HTML đều chứa link; HTML escape được tên `<b>`.
  - `TestSMTPAgainstMailpit` (testcontainers `axllent/mailpit`): gửi 1 thư, rồi `GET /api/v1/messages` của Mailpit thấy đúng tiêu đề.
  - `TestLoadPublicURL`: `"http://x/"` → `"http://x"`.
- [ ] **Step 2:** Run `go test ./internal/platform/mail/ ./internal/config/ -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mail): gửi email SMTP và mẫu thư xác minh, đặt lại mật khẩu`

---

### Task 7: `AuthService`

**Files:**
- Modify: `proto/monarch/v1/auth.proto`:
  - thêm `rpc ResendVerificationEmail(ResendVerificationEmailRequest) returns (ResendVerificationEmailResponse)`;
  - thêm `string session_token` vào `RegisterResponse`;
  - comment ghi rõ `session_token` chỉ được điền cho client native.
- Create: `backend-go/internal/auth/service.go`, `service_test.go`
- Create: `backend-go/internal/testenv/api.go` (helper dựng server test)

**Hành vi** (cố định):
- **`Register`:**
  - chuẩn hoá input (Task 4);
  - trong 1 transaction: `CreateUser` (role `player`), tạo token `verify_email` hạn 24 giờ, tạo phiên;
  - sau khi commit: gửi thư xác minh. Gửi lỗi thì chỉ ghi log, không làm đăng ký thất bại;
  - trả về `user`, và set cookie phiên qua `res.Header().Add("Set-Cookie", …)`;
  - trùng email hoặc tên → `apperr.FromDB`.
- **`Login`:**
  - sai email hoặc sai mật khẩu đều trả `Unauthenticated`/`MsgBadCredentials`. Không có user thì gọi `DummyCheck`;
  - user bị khoá → `apperr.Banned`;
  - thành công thì set cookie.
- **Điền `session_token` trong response:** chỉ khi request **không có header `Origin`** (client native). Trình duyệt luôn chỉ nhận cookie.
- **`Logout`:** thu hồi phiên hiện tại và xoá cookie.
- **`VerifyEmail`:** `ConsumeEmailToken(purpose verify_email)`, rồi `MarkEmailVerified`. Token sai, hết hạn hoặc đã dùng → `InvalidArgument`/`MsgBadLink`. Đã xác minh rồi mà dùng token cũ thì vẫn trả `MsgBadLink` (vì token chỉ dùng 1 lần).
- **`ResendVerificationEmail`:** cần đăng nhập. Đã xác minh rồi → `FailedPrecondition`, thông điệp `"Email đã được xác minh."`. Còn lại thì vô hiệu các token `verify_email` cũ, tạo token mới, gửi thư.
- **`RequestPasswordReset`:** luôn trả thành công, kể cả khi email không tồn tại. Nếu user có tồn tại: vô hiệu token `reset_password` cũ, tạo token hạn 1 giờ, gửi thư.
- **`ResetPassword`:**
  - kiểm tra mật khẩu mới;
  - trong 1 transaction: `ConsumeEmailToken(reset_password)`, `SetUserPassword`, `RevokeUserSessions(except nil)`, `MarkEmailVerified` nếu chưa (vì nhận được thư chứng tỏ sở hữu email).
- **`ListSessions`:** trả các phiên còn hiệu lực, đánh dấu `current` cho phiên đang dùng.
- **`RevokeSession`:** chỉ thu hồi được phiên của chính mình. Id lạ hoặc của người khác → `NotFound`, thông điệp `"Không tìm thấy phiên."`.
- **`StartGoogleLogin` / `CompleteGoogleLogin`:** vẫn `Unimplemented` (làm ở giai đoạn 5).
- **IP và user agent của phiên:** lấy bằng `ratelimit.ClientIP` (Task 9). Trước khi Task 9 xong thì dùng `req.Peer().Addr`.

**Interfaces:**
- Consumes: Task 2 (store, testenv), 3, 4, 5, 6.
- Produces:
  - `auth.NewService(d ServiceDeps) *Service`, với `ServiceDeps{Pool *pgxpool.Pool; Queries *store.Queries; Sessions *Sessions; Mailer mail.Sender; PublicURL string; CookieSecure bool; Now func() time.Time; Log *slog.Logger}`. `*Service` implement `monarchv1connect.AuthServiceHandler`.
  - `testenv.StartAPI(t, env *Env, opts ...APIOption) *API`, với `API{URL string; HTTP *http.Client (có cookie jar); Mail *mail.Fake}`. Dựng `server.NewHandler` thật trên `httptest.NewServer`; mặc định Origin hợp lệ là `http://test.local`.

- [ ] **Step 1: Viết test lỗi trước** (gọi bằng client Connect thật, gửi kèm header `Origin: http://test.local` để mô phỏng trình duyệt):
  - `TestRegisterLoginEmailVariants`:
    1. đăng ký `" Quan@Example.COM "` → có cookie, `RegisterResponse.session_token == ""`;
    2. đăng nhập `quan@example.com` (client mới) → thành công.
  - `TestRegisterConcurrentDuplicate`: 10 goroutine cùng đăng ký một email → đúng 1 thành công, 9 lỗi `AlreadyExists`. Lặp lại tương tự với tên hiển thị trùng (email khác nhau).
  - `TestLoginWrongPasswordAndUnknownEmailSameError`: cả hai trường hợp đều ra `CodeUnauthenticated` và `MsgBadCredentials`.
  - `TestNativeClientGetsToken`: `Login` không có Origin → `session_token != ""`. Gọi `GetMe` với `Authorization: Bearer` + token đó → qua được interceptor (handler `GetMe` hoàn thiện ở Task 8; tạm thời chỉ cần lỗi không phải `Unauthenticated`).
  - `TestVerifyEmailFlow`:
    1. lấy token từ link trong `Mail.Sent()[0]`;
    2. `VerifyEmail` → OK, `email_verified_at` khác null;
    3. gọi lại với token đó → `MsgBadLink`.
  - `TestResetPasswordRevokesSessionsAndTokenSingleUse`:
    1. đăng ký (client A có cookie), rồi `RequestPasswordReset`;
    2. `ResetPassword` bằng token trong thư;
    3. client A gọi API cần đăng nhập → `Unauthenticated`;
    4. đăng nhập bằng mật khẩu mới → OK;
    5. dùng lại token reset → `MsgBadLink`.
  - `TestRequestPasswordResetUnknownEmail`: trả OK và `Mail.Sent()` rỗng.
  - `TestRevokeOtherUsersSession`: dùng id phiên của người khác → `NotFound`.
  - `TestBannedLogin`: đặt `banned_until` trực tiếp trong DB → `Login` trả `PermissionDenied` có kèm lý do.
- [ ] **Step 2:** Run `go test ./internal/auth/ -run 'TestRegister|TestLogin|TestNative|TestVerify|TestReset|TestRequest|TestRevoke|TestBanned' -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt `Service`, `testenv.StartAPI`, và mount handler trong `server` (xem Interfaces của Task 12; trong lúc chờ thì thêm field `Auth` vào `server.Deps`).
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): AuthService đăng ký, đăng nhập, xác minh email, đặt lại mật khẩu, phiên`

---

### Task 8: `AccountService` (một phần)

**Files:**
- Create: `backend-go/internal/account/service.go`, `service_test.go`

**Hành vi:**
- **`GetMe`:** trả về `Me`. Tạm thời `ratings` rỗng và `points` lấy từ `users.points`; Elo làm ở giai đoạn 2.
- **`UpdateProfile`:** áp dụng các trường không rỗng: `display_name` (chuẩn hoá, trùng → `MsgNameTaken`) và `avatar` (phải thuộc `Avatars`).
- **`GetPublicProfile`:** public, `user_id` sai định dạng hoặc không tồn tại → `NotFound`, thông điệp `"Không tìm thấy người chơi."`. Không trả email.
- **`SetLoadout`:** vẫn `Unimplemented`, vì cần catalog (giai đoạn 2).

**Interfaces:**
- Produces: `account.NewService(q *store.Queries, log *slog.Logger) *Service`, implement `monarchv1connect.AccountServiceHandler`.

- [ ] **Step 1: Viết test lỗi trước:**
  - `TestGetMe`: sau khi đăng ký thì `email_verified == false`, `user.role == ROLE_PLAYER`, avatar là `"pawn"`.
  - `TestUpdateProfile`: đổi tên thành `"Vua Cờ"` → OK; đổi trùng tên user khác → `AlreadyExists`; avatar `"dragon"` → `InvalidArgument`.
  - `TestGetPublicProfileHidesEmail`: response JSON không chứa chuỗi email; id lạ → `NotFound`.
- [ ] **Step 2:** Run `go test ./internal/account/ -run 'TestGetMe|TestUpdateProfile|TestGetPublicProfile' -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt và mount vào server.
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(account): GetMe, UpdateProfile, GetPublicProfile`

---

### Task 9: Rate limit

**Files:**
- Create: `backend-go/internal/ratelimit/limiter.go`, `interceptor.go`, `clientip.go`, kèm `limiter_test.go`, `clientip_test.go`, `interceptor_test.go`
- Modify: `backend-go/internal/config/config.go` (+ test): `TrustedProxies []netip.Prefix` đọc từ `TRUSTED_PROXIES` (CIDR, phân cách bằng dấu phẩy). Mặc định `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8,::1/128,fc00::/7`, vì Caddy nằm trong mạng Docker.

**Thuật toán:** GCRA chạy trong một script Lua (atomic). Khoá Redis `rl:{rule}:{subject}` lưu TAT theo mili-giây, có `PEXPIRE` bằng cửa sổ thời gian. Script trả về `(allowed, retry_after_ms)`. **Redis lỗi thì cho qua** (ghi log `warn`), không làm sập API.

**Bảng luật** (cố định):

| Procedure | Chủ thể | Giới hạn |
|---|---|---|
| `Register` | IP | 5 / giờ |
| `Login` | IP | 10 / phút |
| `Login` | email đã chuẩn hoá | 5 / phút |
| `RequestPasswordReset` | IP | 3 / giờ |
| `RequestPasswordReset` | email | 3 / giờ |
| `VerifyEmail`, `ResetPassword` | IP | 10 / phút |
| `ResendVerificationEmail` | user | 3 / giờ |
| `IssueTicket` | user | 30 / phút |
| mọi procedure còn lại | user (đã đăng nhập) hoặc IP | 300 / phút |

**Interfaces:**
- Produces:
  - `ratelimit.Rule{Name string; Limit int; Window time.Duration}`
  - `ratelimit.NewLimiter(rdb *redis.Client, log *slog.Logger) *Limiter` với method `Allow(ctx, rule Rule, subject string) (ok bool, retryAfter time.Duration)`
  - `ratelimit.ClientIP(peerAddr string, h http.Header, trusted []netip.Prefix) string`: đọc `X-Forwarded-For` từ phải sang trái, bỏ qua các IP thuộc dải tin cậy. Peer không thuộc dải tin cậy thì dùng chính IP của peer.
  - `ratelimit.NewInterceptor(l *Limiter, trusted []netip.Prefix) connect.Interceptor`: đặt **sau** interceptor xác thực (để biết user). Bị chặn thì trả `apperr.RateLimited` và set header phản hồi `Retry-After`. Để luật theo email đọc được email, dùng interface `interface{ GetEmail() string }` trên request message.

- [ ] **Step 1: Viết test lỗi trước:**
  - `TestGCRA` (testenv Redis): rule 3/phút → 3 lần đầu được, lần 4 bị chặn với `retryAfter` trong khoảng 1–20 giây.
  - `TestRedisDownAllows`: client Redis trỏ tới cổng đóng → `ok == true`.
  - `TestClientIP`:
    - peer `172.18.0.5` (tin cậy), XFF `"203.0.113.9, 172.18.0.2"` → `203.0.113.9`;
    - peer `198.51.100.1` (không tin cậy), XFF giả → `198.51.100.1`.
  - `TestLoginRateLimitedByEmail`, qua `testenv.StartAPI`: 6 lần đăng nhập sai cùng email → lần 6 trả `CodeResourceExhausted`, có header `Retry-After`.
- [ ] **Step 2:** Run `go test ./internal/ratelimit/ ./internal/config/ -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt, gắn interceptor vào server. Chuyển `auth.Service` sang dùng `ClientIP` khi ghi IP của phiên.
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ratelimit): giới hạn tần suất GCRA trên Redis`

---

### Task 10: Realtime: vé, bus, hub WebSocket, presence

**Files:**
- Create: `backend-go/internal/realtime/topics.go`, `tickets.go`, `bus.go`, `hub.go`, `ws.go`, `presence.go`, `service.go`
- Create: `backend-go/internal/realtime/realtime_test.go`
- Modify: `backend-go/go.mod` (thêm `github.com/coder/websocket`)

**Thiết kế** (cố định):
- **Topic:**
  - `UserTopic(id) = "user:" + id`, `SystemTopic = "system"`;
  - kênh Redis của sự kiện là `rt:ev:{topic}`, kênh điều khiển là `rt:ctl`;
  - `seq` cấp bằng `INCR rt:seq:{topic}` lúc publish.
- **Vé:** khoá `ws:ticket:{sha256(raw) hex}` mang giá trị user id, `SET … EX 30`. Đổi vé bằng `GETDEL` nên mỗi vé chỉ dùng được 1 lần.
- **`GET /ws?ticket=…`:**
  - có header `Origin` thì Origin phải nằm trong danh sách cho phép, nếu không trả 403. Không có Origin (client native) thì cho qua, vì vé đã là bằng chứng xác thực;
  - vé sai hoặc đã dùng → 401;
  - user bị khoá → 403;
  - accept xong thì gửi ngay `ServerEvent{hello}` (topic `""`, seq 0), rồi tự đăng ký 2 topic `user:{id}` và `system`.
- **Kết nối:**
  - mỗi kết nối có hàng đợi gửi giới hạn **64** message. Hàng đợi đầy thì đóng kết nối với mã **1013** ("try again later") và không chặn luồng phát chung;
  - ping mỗi **20 giây**;
  - đọc được bất kỳ khung dữ liệu nào từ client → đóng với mã **1008**, lý do `"client messages are not accepted"`.
- **Hub:**
  - giữ map `topic → tập kết nối` cục bộ trên instance;
  - khi topic có kết nối đầu tiên thì `SUBSCRIBE rt:ev:{topic}`, khi kết nối cuối rời đi thì `UNSUBSCRIBE`;
  - message nhận từ Redis được giải mã protojson rồi phát cho các kết nối cục bộ của topic đó.
- **Định dạng gửi:** protojson của `ServerEvent`, frame text.
- **Presence:** khi user còn ít nhất 1 kết nối trên instance thì `SET presence:{userID} {instanceID} EX 15`, làm mới mỗi 5 giây. Kết nối cuối đóng thì `DEL`.
- **Điều khiển:** message `{"kind":"disconnect_user","user_id":"…"}` trên `rt:ctl` khiến mọi instance đóng kết nối của user đó với mã **4001**. Giai đoạn 3 sẽ thêm `watch` và `unwatch` vào cùng kênh này.

**Interfaces:**
- Produces:
  - `realtime.NewTickets(rdb *redis.Client, ttl time.Duration) *Tickets` (ttl 0 thì lấy mặc định 30 giây) với `Issue(ctx, userID uuid.UUID) (raw string, expiresAt time.Time, err error)` và `Redeem(ctx, raw string) (uuid.UUID, error)`; cùng `ErrBadTicket`.
  - `realtime.NewBus(rdb *redis.Client) *Bus` với `Publish(ctx, topic string, ev *monarchv1.ServerEvent) error` và `DisconnectUser(ctx, userID uuid.UUID) error`.
  - `realtime.NewHub(o HubOptions) *Hub`, với `HubOptions{Redis *redis.Client; Tickets *Tickets; Users UserLookup; AllowedOrigins []string; SendBuffer int; PingInterval, PresenceTTL, PresenceRefresh time.Duration; Log *slog.Logger}`. Giá trị 0 lấy mặc định 64 / 20s / 15s / 5s.
  - `UserLookup` interface `{ IsBanned(ctx, uuid.UUID) (bool, error) }`.
  - Method của `*Hub`: `Run(ctx) error` (vòng pub/sub, chặn đến khi ctx bị huỷ), `ServeHTTP(w, r)`, `Connections() int`.
  - `realtime.Online(ctx, rdb, userID uuid.UUID) (bool, error)`.
  - `realtime.NewService(t *Tickets) *Service` implement `monarchv1connect.RealtimeServiceHandler` (`IssueTicket`, cần đăng nhập).

- [ ] **Step 1: Viết test lỗi trước** (testenv Redis; hai `Hub` dùng chung một Redis để mô phỏng hai instance A và B):
  - `TestHelloFirst`: kết nối tới B → message đầu tiên là `hello`, có `connection_id` và `server_time`.
  - `TestCrossInstanceUserEvent`: WebSocket mở ở B, publish `PointsChanged` tới `user:{id}` qua Bus của A → B nhận được, `seq == 1`. Publish lần 2 → `seq == 2`.
  - `TestTicketSingleUseAndExpiry`: dùng vé lần 2 → 401; vé tạo bằng `NewTickets(rdb, time.Second)` rồi chờ 1,5 giây → 401.
  - `TestRejectsBadOrigin`: `Origin: http://evil.example` → 403. Không có Origin + vé hợp lệ → kết nối được.
  - `TestClientDataFrameCloses1008`: client gửi `"hi"` → nhận close code 1008.
  - `TestSlowConsumerDoesNotBlockOthers`:
    - client X không đọc, client Y đọc bình thường, cùng một user (cùng topic);
    - publish 500 sự kiện;
    - Y nhận đủ 500 trong vòng 5 giây, X bị đóng với mã 1013.
  - `TestPresence`: khi đang kết nối thì `Online == true`. Đóng kết nối thì `Online == false` trong vòng 1 giây.
  - `TestDisconnectUser`: `Bus.DisconnectUser` gọi từ A → kết nối ở B nhận close code 4001.
  - `TestIssueTicketRequiresLogin`, qua `testenv.StartAPI`: không đăng nhập → `Unauthenticated`; đã đăng nhập → vé dùng được với `/ws`.
- [ ] **Step 2:** Run `go test ./internal/realtime/ -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt, mount `/ws` và `RealtimeService` vào server.
- [ ] **Step 4:** Chạy lại, thêm `-race`. Expected: PASS, không có data race.
- [ ] **Step 5: Commit** `feat(realtime): vé WebSocket, bus Redis, hub, presence`

---

### Task 11: Tạo admin đầu tiên

**Files:**
- Create: `backend-go/internal/admin/bootstrap.go`, `bootstrap_test.go`
- Modify: `backend-go/cmd/api/main.go`

**Hành vi:**
- **`api admin create --email E --name N`:**
  - đọc mật khẩu từ stdin (1 dòng). Có cờ `--generate-password` thì sinh mật khẩu ngẫu nhiên 20 ký tự và in **một lần duy nhất** ra stdout;
  - tạo user role `admin`, email coi như đã xác minh;
  - email đã tồn tại thì báo lỗi và gợi ý dùng `promote`.
- **`api admin promote --email E`:** đổi role của user có sẵn thành `admin`.
- **`BOOTSTRAP_ADMIN_EMAIL`:** lúc khởi động, nếu `CountAdmins() == 0` và user có email đó đã tồn tại thì nâng lên `admin` và ghi log `info`. User chưa tồn tại thì ghi log `warn`, không tự tạo (để không phải để mật khẩu trong biến môi trường).
- **`api` không có tham số, hoặc `api serve`:** chạy server như hiện tại.
- **Trong Docker** (distroless, không có shell), cách chạy là `docker compose run --rm api admin create …`. Cập nhật `deploy/README.md` cho đúng.

**Interfaces:**
- Produces:
  - `admin.CreateAdmin(ctx, q *store.Queries, email, name, password string) (store.User, error)`
  - `admin.Promote(ctx, q *store.Queries, email string) error`
  - `admin.BootstrapFromEnv(ctx, q *store.Queries, email string, log *slog.Logger) error`

- [ ] **Step 1: Viết test lỗi trước:**
  - `TestCreateAdmin`: user tạo ra có role admin, email đã xác minh. Tạo lần 2 cùng email → lỗi.
  - `TestBootstrapPromotesOnlyWhenNoAdmin`:
    - có user thường `x@y.vn`, chưa có admin → được nâng lên admin;
    - đã có admin khác → không đổi gì.
- [ ] **Step 2:** Run `go test ./internal/admin/ -v`. Expected: FAIL.
- [ ] **Step 3:** Cài đặt và thêm lệnh con trong `main.go`, dùng `flag.NewFlagSet`, không thêm thư viện CLI.
- [ ] **Step 4:** Chạy lại. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): lệnh tạo và nâng quyền admin đầu tiên`

---

### Task 12: Ghép nối server, smoke test trên stack dev

**Files:**
- Modify: `backend-go/internal/server/server.go`, `server_test.go`, `backend-go/cmd/api/main.go`
- Create: `backend-go/internal/smoke/smoke_test.go` (`//go:build smoke`)
- Modify: `Makefile` (target `smoke`), `deploy/README.md` (mục "Kiểm tra nhanh")

**Interfaces:**
- Produces, `server.Deps`:

  ```go
  type Deps struct {
      Postgres, Redis Pinger
      Origins         []string
      Interceptors    []connect.Interceptor // thứ tự: validate → auth → ratelimit
      Auth     monarchv1connect.AuthServiceHandler     // nil → Unimplemented
      Account  monarchv1connect.AccountServiceHandler  // nil → Unimplemented
      Realtime monarchv1connect.RealtimeServiceHandler // nil → Unimplemented
      WS       http.Handler                            // nil → 501
  }
  ```

  Toàn bộ mux được bọc trong `auth.OriginGuard(Origins, …)`. `main.go` dựng mọi dependency, chạy `hub.Run` cùng server và tắt cả hai khi nhận tín hiệu dừng. `realtime.UserLookup` được cài trong `main.go` bằng một adapter nhỏ quanh `store.GetUserByID`: bị khoá khi `banned_until > now`.

- **Lưu ý:** target `make seed` và lệnh `migrate seed` (nạp catalog asset) do chủ dự án viết. Giữ nguyên, và chạy `make seed` sau `make migrate` khi dựng stack dev cho smoke test.

- [ ] **Step 1:** Thêm các test vào `server_test.go`:
  - test cũ vẫn qua khi `Deps` để trống;
  - `TestInterceptorOrder`: request không hợp lệ theo protovalidate trả `InvalidArgument` mà không tốn lượt rate limit;
  - mọi service khác vẫn trả `CodeUnimplemented`.
- [ ] **Step 2:** Viết smoke test, chạy với `-base=http://localhost:8080 -mailpit=http://localhost:8025`:
  1. đăng ký email ngẫu nhiên;
  2. đọc token xác minh qua API của Mailpit, rồi `VerifyEmail`;
  3. `Login` không gửi Origin để lấy token;
  4. `GetMe` → `email_verified == true`;
  5. `IssueTicket` → mở `ws://localhost:8080/ws?ticket=…` → nhận `hello`.
- [ ] **Step 3:** Chạy toàn bộ test.
  Run: `make test` → Expected: tất cả PASS.
  Run: `cd backend-go && go test -race ./...` → Expected: PASS.
- [ ] **Step 4:** Chạy smoke trên stack dev.
  Run: `make dev` (detached: `docker compose -f deploy/compose.dev.yaml up -d --build`), chờ `/readyz` trả 200, rồi `make smoke`.
  Expected: PASS. UI Mailpit (http://localhost:8025) có thư "Xác minh email Monarch".
- [ ] **Step 5:** Tạo admin trên stack dev, kiểm tra đầu-cuối.
  Run: `echo 'MatKhau@123' | docker compose -f deploy/compose.dev.yaml exec -T api go run ./cmd/api admin create --email admin@monarch.local --name "Quản trị"`
  Expected: in ra id user. Đăng nhập bằng tài khoản này rồi gọi `GetMe` → `ROLE_ADMIN`.
- [ ] **Step 6: Commit** `feat(server): ghép nối giai đoạn 1 và smoke test trên stack dev`

---

## Ngoài phạm vi giai đoạn này (để không ai làm thừa)

- Đăng nhập Google, Turnstile: giai đoạn 5.
- Catalog, `SetLoadout`, Elo, điểm từ ván đấu: giai đoạn 2.
- `WatchGame`, bảng xếp hạng, chế độ bảo trì: giai đoạn 3.
- `Admin*Service`, audit log, bảng `bans`: giai đoạn 4.
- Trang web cho các link trong email: giai đoạn 6.
