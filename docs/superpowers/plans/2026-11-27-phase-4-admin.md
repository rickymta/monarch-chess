# Giai đoạn 4: Admin. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Moderator và admin quản lý được người chơi, ván đấu, báo cáo, cửa hàng, cài đặt (gồm thưởng level và mùa, bảo trì, banner) và hàng đợi outbox tiến trình qua app `frontend/apps/admin`. Mọi thao tác ghi đều để lại audit log, và dashboard nhận số liệu live qua topic `admin`.

**Architecture:**
- **Phân quyền ở một chỗ:** interceptor mới `admin.NewInterceptor` chạy sau interceptor xác thực. Nó tra bảng `admin.Procedures` (procedure → vai trò tối thiểu) cho mọi RPC có tiền tố `/monarch.v1.Admin` và **từ chối mặc định** RPC admin nào không có trong bảng. Interceptor cũng lưu IP client vào context để audit log dùng.
- **Audit log:** package mới `internal/audit` có `audit.Record(ctx, q, Entry)`, ghi trong **cùng transaction** với thao tác. Actor lấy từ `principal`, IP từ context. Bảng `admin_audit_log` là append-only (trigger chặn UPDATE, DELETE, TRUNCATE).
- **Mỗi service admin nằm cạnh miền nghiệp vụ của nó**, để dùng lại code nội bộ mà không tạo vòng import:
  - `game.AdminService` (ván, huỷ, annul) ở `internal/game/admin.go`;
  - `report.AdminService` ở `internal/report/admin.go`;
  - `shop.AdminCatalogService` ở `internal/shop/admin.go`;
  - `system.AdminSettingsService` ở `internal/system/admin.go`;
  - `progression.AdminService` (outbox) ở `internal/progression/admin.go`;
  - `admin.UserService` và `admin.StatsService` ở `internal/admin/`;
  - `audit.Service` (đọc log) ở `internal/audit/`.
- **Số liệu live:** worker `admin.StatsWorker` chạy mỗi 5 giây, có leader lock, đếm người online, ván đang chơi và độ dài hàng đợi, rồi phát `AdminStats` lên topic `admin`. Hub đăng ký topic `admin` cho kết nối của moderator/admin thông qua `TopicLookup` (không sửa `register`).
- **Annul ván:** một transaction khoá `games`, rồi `users` tăng dần, rồi `ratings` tăng dần. Trong đó: hoàn Elo theo `rating_changes`, hoàn điểm thắng bằng giao dịch `annul`, đặt `termination = 'annulled'`, và ghi `progression_outbox(kind = 'annul')`. Worker tiến trình (đã có từ giai đoạn 2) lo phần XP, điểm rank và thu hồi đồ thưởng.
- **Một migration duy nhất** `00007_admin.sql`, do Task 2 tạo và các task sau nối thêm.
- **Frontend:** `apps/admin` đã có khung (router code-based, basepath `/admin`, Tailwind 4, shadcn, Recharts, TanStack Table, dashboard và login giả). Giai đoạn này nối RPC thật, thêm đăng nhập có kiểm vai trò, một client WebSocket nhỏ cho topic `admin`, và làm đủ các khu vực ở spec mục 9.

**Tech Stack:**
- Backend giữ nguyên (Go 1.27, connect-go, pgx/v5 + sqlc, goose, go-redis v9, protovalidate, testcontainers-go), không thêm dependency.
- Frontend: React 19, Vite 8, TanStack Router/Query/Table, `@connectrpc/connect-query`, Recharts 3, Tailwind 4 + shadcn (new-york), Vitest 5 + Testing Library.
- Thêm duy nhất `chess.js` vào `apps/admin` để dựng lại thế cờ khi xem lại nước đi.

**Spec:**
- `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`: mục 9 (toàn bộ), 8.3 (vai trò, khoá tài khoản), 8.4 (topic `admin`, `AdminStats`), 8.7 (annul hoàn Elo), 8.8 (sổ điểm), 8.10 (`bans`, `admin_audit_log`), 10 (`apps/admin`), quyết định 12.3 (`/admin`) và 12.11 (số dư được âm khi annul).
- `docs/superpowers/specs/2026-11-27-progression-design.md`: mục 5.8 (annul), mục 4 bước 4 (outbox lỗi), các key thưởng `level_rewards`/`season_rewards`.
- Việc tồn đọng: `2026-11-27-phase-2-followups.md` (mục "Cấu hình"), `2026-11-27-phase-3-followups.md` (mục "Phải làm trước hoặc ngay đầu giai đoạn 4").

## Câu hỏi sản phẩm cần chủ dự án quyết

1. **Ai được khoá ai?** Đề xuất: chỉ được khoá, mở khoá hay đăng xuất người có **vai trò thấp hơn** mình. Moderator thao tác được với player; admin thao tác được với player và moderator. Không ai thao tác được với chính mình. Muốn khoá một admin thì phải hạ vai trò trước.
2. **Khoá người đang có ván:** đề xuất để như cơ chế sẵn có. Lệnh khoá ngắt WebSocket, sau 60 giây (`disconnect_timeout_seconds`) abandon watcher tự xử thua. Phương án khác là xử thua (`abandon`) ngay trong lệnh khoá.
3. **Ván bị annul hiển thị thế nào với người chơi?** Đề xuất: xoá kết quả (`result = NULL`), đặt `termination = 'annulled'`, và app web hiện "Ván đã bị huỷ kết quả". Kết quả gốc chỉ còn trong audit log (cột `before`). Phương án khác là giữ kết quả gốc kèm nhãn "không tính". Lựa chọn này ảnh hưởng tới app web mà session `web-phase3-ui` đang làm.
4. **Báo cáo kèm ván** (câu hỏi treo từ giai đoạn 3): người báo cáo có bắt buộc phải là một trong hai người chơi của ván không? Hiện tại chỉ người **bị** báo cáo phải chơi trong ván, nên khán giả cũng báo cáo được. Đề xuất giữ nguyên, để khán giả báo cáo gian lận.

## Quyết định do người lập kế hoạch tự chốt (chủ dự án kiểm tra giúp)

- **Phân quyền theo đúng bảng ở spec mục 9.** Moderator được dùng Dashboard, Người dùng (xem, khoá, mở khoá, đăng xuất mọi phiên), Ván đấu (xem, PGN, huỷ, annul) và Báo cáo. Chỉ admin được cộng/trừ điểm, reset Elo, xác minh email thủ công, đổi vai trò, sửa Cửa hàng, sửa Cài đặt (gồm thưởng, bảo trì, banner), xem Audit log và màn hình outbox tiến trình.
- **Cộng/trừ điểm:** `delta ≠ 0`, `|delta| ≤ 1.000.000`, bắt buộc ghi lý do. Không cho trừ làm số dư âm (khác với annul, nơi spec 12.11 cho phép âm).
- **Reset Elo** một thể thức: đưa về 1200 và `games = 0`, không xoá `rating_changes` cũ. Giá trị cũ nằm trong audit log.
- **Đổi vai trò:** không tự đổi vai trò của mình, không hạ admin cuối cùng. Sau khi đổi thì ngắt WebSocket của người đó để topic `admin` được tính lại.
- **Khoá tài khoản:** bắt buộc lý do (1–500 ký tự). Thời hạn chọn từ danh sách có sẵn (1 giờ, 24 giờ, 7 ngày, 30 ngày, vĩnh viễn) hoặc nhập ngày; thời hạn phải ở tương lai. Khoá xong thì: thu hồi mọi phiên, ngắt WebSocket, gửi `AccountBanned`, rời hàng đợi, ghi một dòng `bans`.
- **Huỷ ván đang chơi (admin):** áp cho ván `waiting` hoặc `active`. Kết quả giống `Abort` của người chơi: `status = aborted`, không Elo, không điểm.
- **Annul:** chỉ áp cho ván `finished` chưa bị annul. Ván rated hay casual đều annul được; ván casual chỉ hoàn điểm và tiến trình.
- **Số liệu live:** phát mỗi **5 giây**. "Người online" đếm khoá presence trên Redis bằng `SCAN` (đủ cho mục tiêu 2.000 kết nối; ghi vào followups để thay bằng bộ đếm khi lớn hơn).
- **Biểu đồ:** gom theo ngày giờ Việt Nam, tối đa 366 ngày, mặc định 30 ngày gần nhất. Điểm phát ra là tổng `delta > 0`; điểm tiêu đi là tổng `-delta` của giao dịch `purchase`.
- **Đổi cài đặt** có hiệu lực trên mọi instance trong tối đa 5 giây (TTL cache của `settings.Store`). Instance nhận lệnh xoá cache ngay.
- **Bảo trì và banner** đi qua RPC riêng (`SetMaintenance`, `SetBanner`), không qua `UpdateSettings`, để luôn phát `Announcement` qua topic `system`.
- **Thử lại outbox:** nút "Thử lại" đặt `attempts = 0` và `next_attempt_at = now`, nhưng giữ `last_error` để còn đối chiếu.
- **Audit log** không có thời hạn lưu và không xoá được.

## Global Constraints

### Repo và quy trình
- Worktree `.claude/worktrees/admin-console-b4275f`, branch `feature/quandh/admin_console`, tách từ `develop` @ `8e5a8eb`. Không push; tuyệt đối không push remote `openai`. Không tự merge vào `develop`.
- **Không sửa `frontend/apps/web/**`.** Session `web-phase3-ui` (branch `feature/quandh/web_community`) đang sửa nó và đang thêm field vào `game.proto`/`account.proto`. Giai đoạn này **không sửa `game.proto` và `account.proto`**. Nếu bắt buộc phải sửa thì chỉ thêm field mới ở cuối message, và ghi chú lại lúc merge. Sau mỗi lần đổi proto thì chạy `make gen`; khi merge, file sinh ra được sinh lại.
- Không sửa `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `00002_asset_catalog.sql`, target `seed` trong Makefile, code cũ (`backend/`, `dist/`, `drizzle/`, `package.json` ở gốc, `.openai/`), hay các worktree trong `.Codex`.
- Text cho người dùng bằng tiếng Việt, đặt trong `internal/apperr` (backend) hoặc trong component (frontend). Code và comment bằng tiếng Anh. Không lộ lỗi nội bộ ra client.
- Commit kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

### Dữ liệu, transaction, thời gian (giữ nguyên giai đoạn 2–3)
- **Thứ tự khoá:** dòng `games`, rồi `users` theo id tăng dần, rồi `ratings` theo `user_id` tăng dần. Mọi khoá dòng dùng `FOR NO KEY UPDATE`.
- Chỉ publish và ngắt kết nối **sau khi commit**. Publish lỗi thì ghi log, không trả lỗi.
- Mọi thời điểm lấy từ `now func() time.Time` tiêm vào và truyền vào SQL thành tham số, không dùng `now()` của SQL trong query mới.
- Không đọc settings trong lúc đang giữ khoá dòng.
- **Mọi RPC admin có ghi** gọi `audit.Record` trong cùng transaction với thao tác. Nếu thao tác không đổi gì (ví dụ xác minh email đã xác minh) thì vẫn trả OK nhưng không ghi audit.

### Giá trị cố định
- Vai trò tối thiểu của từng RPC: bảng `admin.Procedures` ở Task 2.
- Lý do (`reason`): bắt buộc 1–500 ký tự với khoá, mở khoá, cộng/trừ điểm, reset Elo, đổi vai trò, huỷ ván, annul; tuỳ chọn (≤ 500) với các RPC còn lại. Ghi chú xử lý báo cáo ≤ 1000 ký tự.
- Phân trang: `PageRequest.page_size` mặc định 20, tối đa 50 (đã có rule); `page` bắt đầu từ 1 (0 coi là 1).
- `AdminStats` mỗi **5 giây**, leader lock `leader:adminstats` TTL **15 giây**.
- Chuỗi thời gian tối đa **366** ngày, gom theo ngày `Asia/Ho_Chi_Minh` (dùng `points.DayStartVN`).
- Outbox "lỗi" là dòng có `processed_at IS NULL AND attempts >= 10` (`progression.maxAttempts`).
- `UpdateItem`: tên 1–64 ký tự, giá 0–1.000.000, `sort_order` 0–10.000. Không đổi được `kind`, `reward_only`, `is_default`.

### Test và sinh code
- Test Go cần Docker gắn `if testing.Short() { t.Skip(...) }`. Worker trong test bị tắt và được gọi `Tick` trực tiếp.
- Mỗi RPC admin có test phân quyền: player bị `PermissionDenied`, khách bị `Unauthenticated`, đúng vai trò thì qua.
- Test frontend mock RPC bằng `createRouterTransport` của `@connectrpc/connect` (giống `apps/web`), không dùng msw.
- RED phải là assertion thật, không chỉ là lỗi biên dịch, khi có thể.
- `make gen` idempotent (`git diff --exit-code` sạch sau khi chạy). Chốt bằng `make test` và smoke trên stack Docker riêng (Task 18).

## Review Focus

1. **Một RPC admin mới quên khai báo quyền,** hoặc một player gọi thẳng RPC admin bằng client Connect: luôn nhận `PermissionDenied`, không bao giờ chạy handler. → `TestEveryAdminProcedureHasRole`, `TestUnknownAdminProcedureDenied` (Task 2)
2. **Annul hai lần, annul trong lúc worker tiến trình đang xử lý `finish` của chính ván đó, hoặc annul khi người thắng đã tiêu hết điểm:** Elo và điểm chỉ hoàn đúng một lần, không deadlock, số dư được phép âm, và ván bị annul không còn tính vào hạn mức 3 ván Elo mỗi cặp mỗi ngày. → `TestAnnulTwiceFails`, `TestAnnulConcurrentWithFinishWorker`, `TestAnnulNegativeBalance`, `TestAnnulFreesPairQuota` (Task 6)
3. **Moderator khoá admin, khoá chính mình, hoặc admin hạ vai trò của admin cuối cùng:** bị từ chối và không ghi audit. → `TestBanHierarchy`, `TestSetRoleLastAdmin` (Task 4)
4. **Người bị khoá đang có WebSocket và đang ở hàng đợi:** kết nối bị đóng, nhận `AccountBanned`, bị loại khỏi hàng đợi, và mọi RPC sau đó trả `PermissionDenied` kèm lý do và thời hạn. → `TestBanDisconnectsAndDequeues` (Task 4)
5. **Admin lưu cài đặt sai** (thể thức `{0,0}` hoặc trùng, mốc thưởng trùng level, vật phẩm không phải `reward_only`, bảng thưởng `null`): bị từ chối với thông điệp tiếng Việt, không ghi gì cả (kể cả các key hợp lệ gửi cùng lúc), và game đang chạy giữ nguyên cài đặt cũ. → `TestUpdateSettingsAtomicReject` (Task 9)

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `proto/monarch/v1/admin_*.proto`, `report.proto`, `admin_progression.proto` (mới) | Rule validate, field mới, `AdminProgressionService`, `SetMaintenance`/`SetBanner` |
| `backend-go/db/migrations/00007_admin.sql` | `admin_audit_log`, `bans`, `rating_changes.annulled_at`, `reports.note` |
| `backend-go/db/queries/{admin_users,admin_games,admin_stats,audit,bans}.sql` (mới) + sửa `ratings,reports,progression,items,settings` | Query của giai đoạn 4 |
| `backend-go/internal/audit/` | `Record`, IP trong context, `AdminAuditService` |
| `backend-go/internal/admin/` | Interceptor phân quyền, `UserService`, `StatsService`, `StatsWorker`, `StaffTopics` |
| `backend-go/internal/game/{admin,annul,pgn}.go` | `AdminGameService`, annul, xuất PGN |
| `backend-go/internal/report/admin.go` | `AdminReportService` |
| `backend-go/internal/shop/admin.go` | `AdminCatalogService` |
| `backend-go/internal/system/admin.go`, `controller.go` | `AdminSettingsService`, sửa `Controller` |
| `backend-go/internal/settings/settings.go` | `Validate`, `Encode`, siết validate |
| `backend-go/internal/progression/admin.go` | `AdminProgressionService` |
| `backend-go/internal/server/server.go`, `internal/app/app.go` | Mount và nối dây |
| `backend-go/internal/testenv/{player,api}.go` | `Staff` client, `SetRole` |
| `frontend/apps/admin/src/**` | App admin |
| `backend-go/internal/smoke/smoke_test.go` | `TestSmokeAdmin` |

---

### Task 1: Proto admin và mount server

**Files:**
- Modify: `proto/monarch/v1/{admin_user,admin_game,admin_report,admin_catalog,admin_settings,admin_stats,admin_audit,report}.proto`, `backend-go/internal/server/server.go`
- Create: `proto/monarch/v1/admin_progression.proto`
- Test: `backend-go/internal/server/server_test.go`

**Interfaces:**
- Produces (proto, chỉ thêm field mới, không đổi số field cũ):
  - Mọi `user_id`/`game_id`/`report_id` trong request admin có `string.uuid = true` (filter tuỳ chọn như `ListGamesRequest.user_id`, `ListAuditLogRequest.actor_id` thêm `ignore = IGNORE_IF_ZERO_VALUE`). `reason` bắt buộc dùng `string = {min_len: 1, max_len: 500}`; `reason` tuỳ chọn dùng `max_len: 500`; `note` dùng `max_len: 1000`. Enum filter dùng `defined_only`.
  - `AdminUser`: thêm `int64 xp = 9; uint32 level = 10; google.protobuf.Timestamp last_seen_at = 11;`.
  - `GetUserResponse`: thêm `repeated PointTransaction transactions = 2;` (50 dòng mới nhất), `repeated AdminSession sessions = 3;` (20 phiên mới nhất), `repeated Report reports_against = 4;` (20), `repeated BanRecord bans = 5;`.
  - Message mới `AdminSession { string id; google.protobuf.Timestamp created_at, last_seen_at, expires_at, revoked_at; string ip; string user_agent; }` và `BanRecord { string id; UserSummary banned_by; string reason; google.protobuf.Timestamp created_at, until; bool permanent; google.protobuf.Timestamp lifted_at; UserSummary lifted_by; string lift_reason; }`.
  - `BanUserRequest`: thêm `bool permanent = 4;` (`until` bị bỏ qua khi `permanent`). `VerifyUserEmailRequest`: thêm `string reason = 2;`.
  - `ListGamesRequest`: thêm `string query = 5;` (mã phòng hoặc tên người chơi), `Termination termination = 6;`.
  - `Report`: thêm `UserSummary handled_by = 10; string note = 11;`.
  - `ListReportsRequest`: thêm `string target_id = 3;`.
  - `UpdateItemRequest`: các field giữ nguyên, thêm rule theo Global Constraints, thêm `string reason = 6;`.
  - `GetSalesStatsResponse` giữ nguyên; `ItemSales` thêm `string name = 4;`.
  - `AdminSettingsService`: thêm `rpc SetMaintenance(SetMaintenanceRequest) returns (SetMaintenanceResponse); rpc SetBanner(SetBannerRequest) returns (SetBannerResponse);` với `SetMaintenanceRequest { bool enabled = 1; string message = 2 [max_len 500]; string reason = 3; }`, `SetBannerRequest { string banner = 1 [max_len 500]; string reason = 2; }`. Cả hai response trả `GetSystemStatusResponse status = 1;`. `UpdateSettingsRequest.settings` có `min_items: 1, max_items: 40`.
  - `ListAuditLogRequest`: thêm `string target_type = 7;`.
  - `admin_progression.proto` (mới): `service AdminProgressionService { rpc ListOutbox(ListOutboxRequest) returns (ListOutboxResponse); rpc RetryOutbox(RetryOutboxRequest) returns (RetryOutboxResponse); }`. `OutboxFilter { UNSPECIFIED=0; FAILED=1; PENDING=2; ALL=3 }`. `OutboxRow { string game_id; string kind; uint32 attempts; string last_error; google.protobuf.Timestamp created_at, next_attempt_at, processed_at; }`. `ListOutboxRequest { PageRequest page; OutboxFilter filter; }`, `RetryOutboxRequest { string game_id [uuid]; string kind [in: "finish","annul"]; string reason; }`, `RetryOutboxResponse { OutboxRow row; }`.
- `server.Deps` có thêm 8 field handler: `AdminUser`, `AdminGame`, `AdminReport`, `AdminCatalog`, `AdminSettings`, `AdminStats`, `AdminAudit`, `AdminProgression`. Field nil thì mount Unimplemented, giống các service hiện có.

- [ ] **Step 1: Viết test hỏng** `TestAdminServicesMounted` trong `server_test.go`: với `Deps` rỗng, gọi `AdminProgressionService.ListOutbox` qua client Connect. Kỳ vọng `CodeUnimplemented` (không phải 404).
- [ ] **Step 2:** Chạy `cd backend-go && go test ./internal/server/ -count=1`. Kỳ vọng FAIL (service chưa tồn tại).
- [ ] **Step 3: Cài đặt** proto và mount, rồi chạy `make gen && make lint-proto`.
- [ ] **Step 4:** Chạy `cd backend-go && go build ./... && go test ./internal/server/ -count=1` và `cd frontend && pnpm -r typecheck`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(proto): hoàn thiện Admin*Service, thêm AdminProgressionService`.

---

### Task 2: Migration, audit log, interceptor phân quyền, helper test

**Files:**
- Create: `backend-go/db/migrations/00007_admin.sql`, `backend-go/db/queries/audit.sql`, `backend-go/internal/audit/{audit.go,audit_test.go}`, `backend-go/internal/admin/{authz.go,authz_test.go}`
- Modify: `backend-go/internal/app/app.go`, `backend-go/internal/testenv/{player,api}.go`, `backend-go/db/migrations/migrations_test.go`

**Interfaces:**
- Produces:
  - Migration `00007_admin.sql` (Up):
    - `admin_audit_log (id uuid PK, actor_id uuid NOT NULL REFERENCES users(id), action text NOT NULL, target_type text NOT NULL, target_id text NOT NULL, before jsonb, after jsonb, reason text NOT NULL DEFAULT '', ip inet, created_at timestamptz NOT NULL)`; index `(created_at DESC, id)`, `(actor_id, created_at DESC)`, `(target_type, target_id, created_at DESC)`, `(action, created_at DESC)`; trigger append-only `BEFORE UPDATE OR DELETE` mức dòng và `BEFORE TRUNCATE` mức statement.
    - `bans (id uuid PK, user_id uuid NOT NULL REFERENCES users(id), banned_by uuid NOT NULL REFERENCES users(id), reason text NOT NULL, until timestamptz NOT NULL, created_at timestamptz NOT NULL, lifted_at timestamptz, lifted_by uuid REFERENCES users(id), lift_reason text)`. Khoá vĩnh viễn lưu `until = 'infinity'`, giống `users.banned_until`. Index `(user_id, created_at DESC)`.
    - `ALTER TABLE rating_changes ADD COLUMN annulled_at timestamptz;`
    - `ALTER TABLE reports ADD COLUMN note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000);`
    - Down xoá ngược lại.
  - `audit.WithIP(ctx, ip string) context.Context`, `audit.IPFrom(ctx) string`.
  - `audit.Entry { Action, TargetType, TargetID string; Before, After any; Reason string }`. `Before`/`After` được `json.Marshal`; nil thì lưu NULL.
  - `audit.Record(ctx context.Context, q *store.Queries, now time.Time, e audit.Entry) error`: actor từ `principal.From(ctx)`, không có principal thì trả lỗi. IP rỗng hoặc không parse được thì lưu NULL.
  - Hằng action dùng xuyên suốt (trong `audit`): `user.ban`, `user.unban`, `user.revoke_sessions`, `user.adjust_points`, `user.reset_rating`, `user.verify_email`, `user.set_role`, `game.abort`, `game.annul`, `report.resolve`, `report.dismiss`, `catalog.update`, `settings.update`, `system.maintenance`, `system.banner`, `progression.retry`. Target type: `user`, `game`, `report`, `catalog_item`, `setting`, `system`, `outbox`.
  - `admin.Procedures map[string]principal.Role`: mọi procedure của 8 service admin. Moderator: `AdminStatsService/*`, `AdminUserService.{ListUsers,GetUser,BanUser,UnbanUser,RevokeUserSessions}`, `AdminGameService/*`, `AdminReportService/*`. Admin: phần còn lại (`AdjustPoints`, `ResetRating`, `VerifyUserEmail`, `SetUserRole`, `AdminCatalogService/*`, `AdminSettingsService/*`, `AdminAuditService/*`, `AdminProgressionService/*`).
  - `admin.NewInterceptor(trusted []netip.Prefix) connect.Interceptor`: với procedure có tiền tố `/monarch.v1.Admin`, không có principal thì `Unauthenticated` (`MsgLoginRequired`); không có trong `Procedures` hoặc vai trò thấp hơn thì `PermissionDenied` (`apperr.MsgForbidden = "Bạn không có quyền thực hiện thao tác này."`). Luôn gắn `audit.WithIP(ctx, ratelimit.ClientIP(peer, header, trusted))`. Thứ bậc: player < moderator < admin.
  - `app.New` nối interceptor ngay sau `auth.NewInterceptor`.
  - testenv: `(*Player).SetRole(t, role string)` cập nhật DB trực tiếp; `(*Player).Staff` kiểu `testenv.StaffClients` chứa client của 8 service admin, dùng chung cookie với player; `(*API).Guest()` cũng có `Staff`.

- [ ] **Step 1: Viết test hỏng:**
  - `TestEveryAdminProcedureHasRole`: duyệt mọi service có tên bắt đầu bằng `monarch.v1.Admin` trong `protoregistry.GlobalFiles` và mọi method của chúng. Mỗi procedure phải có trong `admin.Procedures`.
  - `TestUnknownAdminProcedureDenied`: interceptor với procedure giả `/monarch.v1.AdminFooService/Bar` và principal admin. Kỳ vọng `PermissionDenied`.
  - `TestAdminAuthz` (tích hợp): khách gọi `AdminUserService.ListUsers` nhận `Unauthenticated`; player nhận `PermissionDenied` với `MsgForbidden`; moderator gọi `AdminAuditService.ListAuditLog` nhận `PermissionDenied`. Handler ở đây vẫn là Unimplemented, nên moderator gọi `ListUsers` nhận `Unimplemented` (chứng tỏ đã qua phân quyền).
  - `TestAuditAppendOnly`: `UPDATE`, `DELETE`, `TRUNCATE admin_audit_log` đều lỗi với thông điệp chứa `append-only`.
  - `TestAuditRecord`: `audit.Record` trong transaction đã rollback thì không để lại dòng nào; transaction commit thì có đúng một dòng với actor, IP và JSON before/after đúng.
  - `TestMigrationsUpDownUp` hiện có phải qua với 00007.
- [ ] **Step 2:** Chạy `cd backend-go && go test ./internal/admin/ ./internal/audit/ ./db/... -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`.
- [ ] **Step 4:** Chạy `cd backend-go && go test ./... -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin): audit log append-only, phân quyền moderator/admin, migration 00007`.

---

### Task 3: AdminUserService: tìm kiếm và hồ sơ

**Files:**
- Create: `backend-go/db/queries/admin_users.sql`, `backend-go/internal/admin/{users.go,users_read_test.go}`
- Modify: `backend-go/internal/app/app.go`

**Interfaces:**
- Consumes: `admin.Procedures`, `testenv.StaffClients` (Task 2).
- Produces:
  - `admin.NewUserService(admin.UserDeps{Pool, Queries, Bus, Queue game.QueueLeaver, Sessions *auth.Sessions, Now, Log}) *admin.UserService`. Task 3 chỉ làm `ListUsers` và `GetUser`; các RPC khác để Task 4.
  - `ListUsers`: `query` (sau khi trim) so khớp `email ILIKE '%q%'` hoặc `display_name ILIKE '%q%'` (escape `%` và `_`); `query` là UUID hợp lệ thì so khớp đúng id. Lọc thêm `role`, và `banned_only` (`banned_until > now`). Sắp xếp `created_at DESC, id DESC`, trả `PageInfo.total`.
  - `AdminUser` gồm ratings (3 thể thức, thiếu dòng thì 1200/0 ván), `xp`, `level` (`progression.LevelForXP`), `last_seen_at` (max `sessions.last_seen_at`), `banned_until` (vĩnh viễn thì trả `9999-12-31T23:59:59Z`, giống `apperr.Permanent`).
  - `GetUser`: user không tồn tại thì `NotFound` (`MsgPlayerNotFound`). Trả kèm transactions, sessions, reports_against và bans như Task 1 mô tả.
  - Helper dùng chung `admin.toAdminUser(...)` để Task 4 trả lại hồ sơ sau mỗi thao tác.

- [ ] **Step 1: Viết test hỏng** `TestListUsers` (tìm theo một phần email, theo tên, theo UUID; lọc vai trò; `banned_only`; phân trang với `total` đúng; `%` trong `query` được hiểu là ký tự thường) và `TestGetUserProfile` (có giao dịch điểm, phiên, báo cáo, Elo mặc định 1200 cho thể thức chưa chơi; id không tồn tại trả `NotFound`). Thêm ca phân quyền: player bị `PermissionDenied`.
- [ ] **Step 2:** Chạy `go test ./internal/admin/ -run 'TestListUsers|TestGetUserProfile' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối vào `server.Deps.AdminUser`.
- [ ] **Step 4:** Chạy `go test ./internal/admin/ -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin): tìm người dùng và xem hồ sơ`.

---

### Task 4: AdminUserService: khoá, điểm, Elo, vai trò

**Files:**
- Create: `backend-go/db/queries/bans.sql`, `backend-go/internal/admin/users_write_test.go`
- Modify: `backend-go/internal/admin/users.go`, `backend-go/db/queries/{users,sessions,ratings}.sql`, `backend-go/internal/apperr/apperr.go`

**Interfaces:**
- Consumes: `audit.Record` (Task 2), `toAdminUser` (Task 3), `points.Apply`, `realtime.Bus.{Publish,DisconnectUser}`, `game.QueueLeaver`.
- Produces (mọi RPC ghi audit; mọi RPC trả `AdminUser` đã cập nhật, trừ `RevokeUserSessions` và `AdjustPoints`):
  - **Kiểm thứ bậc** `admin.canActOn(actor principal.Principal, target store.User) error`: target là chính mình thì `FailedPrecondition` (`MsgCannotActOnSelf = "Bạn không thể thao tác với tài khoản của chính mình."`); vai trò target ≥ vai trò actor thì `PermissionDenied` (`MsgForbidden`). Áp cho `BanUser`, `UnbanUser`, `RevokeUserSessions`, `SetUserRole`. (Chờ chủ dự án trả lời câu hỏi 1.)
  - **`BanUser`:** `permanent` hoặc `until > now`, nếu không thì `InvalidArgument` (`MsgBanUntilPast = "Thời hạn khoá phải ở tương lai."`). Trong transaction: `LockUserRow`, đặt `banned_until`/`ban_reason`, chèn `bans`, thu hồi mọi phiên còn hiệu lực (`RevokeUserSessions` query mới, đặt `revoked_at = now`), ghi audit (before/after: `banned_until`, `ban_reason`). Sau commit: publish `AccountBanned{until, reason}` lên `user:{id}`, `Bus.DisconnectUser`, `Queue.Leave`. Khoá người đang bị khoá thì ghi đè thời hạn (ghi thêm một dòng `bans` mới).
  - **`UnbanUser`:** người không bị khoá thì `FailedPrecondition` (`MsgNotBanned = "Người này không bị khoá."`). Xoá `banned_until`/`ban_reason`, đặt `lifted_at/lifted_by/lift_reason` cho dòng `bans` chưa gỡ mới nhất.
  - **`RevokeUserSessions`:** thu hồi mọi phiên, ngắt WebSocket, trả `revoked` (số phiên bị thu hồi).
  - **`AdjustPoints`:** `delta == 0` hoặc `|delta| > 1_000_000` thì `InvalidArgument` (`MsgInvalidInput`); số dư sau khi trừ < 0 thì `FailedPrecondition` (`MsgBalanceNegative = "Số dư không đủ để trừ."`). Ghi `points.Apply` với `ReasonAdminAdjust`, `Ref = ""`, `CreatedBy = actor`; publish `PointsChanged` sau commit.
  - **`ResetRating`:** category phải xác định. `EnsureRating`, rồi đặt `rating = 1200, games = 0` (query mới `ResetRating`).
  - **`VerifyUserEmail`:** đã xác minh thì trả OK, không ghi audit.
  - **`SetUserRole`:** role phải xác định; không tự đổi; hạ admin khi `CountAdmins == 1` thì `FailedPrecondition` (`MsgLastAdmin = "Không thể hạ vai trò của admin cuối cùng."`). Sau commit: `Bus.DisconnectUser`. Query `SetUserRole` đổi sang nhận `@now` thay cho `now()`.

- [ ] **Step 1: Viết test hỏng:**
  - `TestBanHierarchy`: moderator khoá admin hoặc moderator khác bị `PermissionDenied`; khoá chính mình bị `FailedPrecondition`; không ca nào ghi audit.
  - `TestBanDisconnectsAndDequeues`: player verified đang mở WebSocket và đang `JoinQueue`. Moderator khoá 24 giờ. Kỳ vọng WebSocket nhận `AccountBanned` rồi bị đóng; `GetQueueStatus` của hàng đợi không còn người đó; `GetMe` bằng cookie cũ trả `PermissionDenied` có lý do; bảng `bans` có 1 dòng; audit có `user.ban`.
  - `TestUnban`: mở khoá thì đăng nhập lại được; mở khoá người không bị khoá thì `FailedPrecondition`; dòng `bans` có `lifted_at`.
  - `TestBanUntilPast`, `TestBanPermanent` (`banned_until = infinity`, `AdminUser.banned_until` = 9999-12-31).
  - `TestAdjustPoints`: cộng 50 ra số dư 50 và một giao dịch `admin_adjust` có `created_by`; trừ 60 bị `FailedPrecondition`; moderator gọi bị `PermissionDenied`.
  - `TestResetRating`, `TestVerifyUserEmail` (lần hai không ghi audit), `TestSetRoleLastAdmin` (admin duy nhất tự hạ hoặc bị hạ đều bị từ chối), `TestSetRoleDisconnects`.
- [ ] **Step 2:** Chạy `go test ./internal/admin/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`.
- [ ] **Step 4:** Chạy `go test ./internal/admin/ ./internal/auth/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin): khoá/mở khoá, đăng xuất mọi phiên, điểm, Elo, vai trò`.

---

### Task 5: AdminGameService: danh sách, xem lại, PGN, huỷ ván

**Files:**
- Create: `backend-go/internal/game/{admin.go,pgn.go,admin_test.go,pgn_test.go}`, `backend-go/db/queries/admin_games.sql`
- Modify: `backend-go/internal/game/actions.go`, `backend-go/internal/app/app.go`

**Interfaces:**
- Produces:
  - `game.NewAdminService(s *game.Service) *game.AdminService` (dùng chung `Deps` của `Service`).
  - `ListGames`: lọc `status`, `user_id` (trắng hoặc đen), `rated_only`, `termination`, `query` (mã phòng khớp chính xác sau `NormalizeCode`, hoặc tên hiển thị ILIKE của một trong hai người). Sắp xếp `created_at DESC, id DESC`. Trả `Game` không kèm `moves` (để nhẹ).
  - `GetGame`: trả `Game` đầy đủ `moves` và mã phòng, với `viewer = uuid.Nil`. Ván `waiting` vẫn xem được.
  - `game.PGN(g store.Game, white, black *store.User, moves []store.GameMove) string`: header `Event "Monarch online"`, `Site` (để trống thì ghi `"?"`), `Date "YYYY.MM.DD"` (ngày bắt đầu theo giờ VN, chưa bắt đầu thì `created_at`), `White`, `Black`, `Result` (`1-0`, `0-1`, `1/2-1/2`, hoặc `*` khi chưa kết thúc hay đã annul), `TimeControl "initial+increment"` (không giới hạn thì `"-"`), `Termination`. Thân là SAN đánh số nước, ngắt dòng ≤ 80 ký tự, kết thúc bằng kết quả.
  - `ExportPgn` trả chuỗi trên.
  - `(*Service).AdminAbort(ctx, gameID uuid.UUID, reason string) (*monarchv1.Game, error)`: khoá ván (`LockGameByID`), status không phải `waiting`/`active` thì `FailedPrecondition` (`MsgGameNotActive`). Kết thúc bằng `outcome{Status: "aborted", Termination: "aborted"}` qua đúng đường `endGame` (xoá `current_game_id`, publish `GameEnded`, `UnwatchTopic`). Ghi audit `game.abort` (before: status, ply) trong cùng transaction. `endGame` được tách để không cần `actionTx.seated`.

- [ ] **Step 1: Viết test hỏng:**
  - `TestAdminListGames` (lọc theo người, trạng thái, mã phòng, rated; phân trang);
  - `TestAdminGetGameWithMoves`;
  - `TestPGN` (bảng: ván chiếu hết nhanh 4 nước cho đúng chuỗi PGN mong đợi; ván không giới hạn; ván đang chơi có `*`);
  - `TestAdminAbortActive` (hai người chơi nhận `GameEnded` với termination `aborted`, `ratings` không đổi, `current_game_id` được xoá, audit có `game.abort`);
  - `TestAdminAbortFinishedFails`;
  - phân quyền: player bị từ chối.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run 'TestAdmin|TestPGN' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối `server.Deps.AdminGame`.
- [ ] **Step 4:** Chạy `go test ./internal/game/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): AdminGameService danh sách, xem lại, PGN, huỷ ván`.

---

### Task 6: AnnulGame

**Files:**
- Create: `backend-go/internal/game/{annul.go,annul_test.go}`
- Modify: `backend-go/internal/game/admin.go`, `backend-go/db/queries/{ratings,points,games}.sql`, `backend-go/internal/apperr/apperr.go`

**Interfaces:**
- Consumes: `audit.Record`, `points.Apply`, `InsertProgressionOutbox`, worker tiến trình hiện có.
- Produces:
  - `(*Service).Annul(ctx, gameID uuid.UUID, reason string) (*monarchv1.Game, error)`. Lấy snapshot settings trước `Begin` (không cần, nhưng giữ quy ước). Trong một transaction:
    1. `LockGameByID`. Status khác `finished` hoặc termination đã là `annulled` thì `FailedPrecondition` (`MsgCannotAnnul = "Chỉ annul được ván đã kết thúc và chưa bị annul."`).
    2. Khoá `users` của hai người theo id tăng dần.
    3. Với các `rating_changes` của ván có `annulled_at IS NULL`: khoá `ratings` theo `user_id` tăng dần, đặt `rating = rating - delta`, `games = greatest(games - 1, 0)` (query mới `RevertRating`), đặt `rating_changes.annulled_at = now` (query mới `AnnulRatingChanges`).
    4. Với mỗi giao dịch `game_win` có `ref = game_id` (query mới `ListGameWinTransactions`): `points.Apply(delta = -tx.delta, ReasonAnnul, Ref = game_id, CreatedBy = actor)`. Số dư được âm (spec 12.11).
    5. `UPDATE games SET result = NULL, termination = 'annulled', version = version + 1, updated_at = @now` (query mới `AnnulGame`). Theo đề xuất ở câu hỏi 3; nếu chủ dự án chọn giữ kết quả thì bỏ `result = NULL`.
    6. `InsertProgressionOutbox(kind = 'annul')`.
    7. `audit.Record(game.annul)`, before `{result, termination, rating_deltas, points_refunded}`, after `{termination: "annulled"}`.
  - Sau commit: publish `PointsChanged` cho người bị trừ điểm. Không phát `GameEnded` lần nữa.
  - `CountPairRatedGamesSince` thêm `AND rc.annulled_at IS NULL`.
  - `AdminGameService.AnnulGame` gọi `Annul`.

- [ ] **Step 1: Viết test hỏng:**
  - `TestAnnulRatedWin`: ván rated A thắng B. Annul thì Elo của cả hai về đúng giá trị trước ván, `ratings.games` giảm 1, A bị trừ đúng số điểm thắng (giao dịch `annul`), game có `termination = annulled` và `result` rỗng. Chạy `Progression.Tick` thì XP và điểm rank được hoàn (kiểm `xp_awards.annulled_at` và `rank_changes.annulled_at`).
  - `TestAnnulTwiceFails` và `TestAnnulActiveFails`.
  - `TestAnnulNegativeBalance`: A tiêu hết điểm (`Buy`) trước khi bị annul, số dư sau annul âm và RPC vẫn OK.
  - `TestAnnulFreesPairQuota`: 3 ván rated cùng cặp trong ngày, annul 1 ván, ván thứ 4 lại được tính Elo.
  - `TestAnnulConcurrentWithFinishWorker`: chạy `Annul` và `Progression.Tick` song song 20 lần trên các ván mới. Không lỗi deadlock (`40P01`); sau khi `Tick` thêm một lần, XP của mỗi người bằng 0.
  - `TestAnnulCasual`: ván casual chỉ hoàn điểm, không đụng `ratings`.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run TestAnnul -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`.
- [ ] **Step 4:** Chạy `go test ./internal/game/ ./internal/progression/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): AnnulGame hoàn Elo, điểm và ghi outbox annul`.

---

### Task 7: AdminReportService

**Files:**
- Create: `backend-go/internal/report/{admin.go,admin_test.go}`
- Modify: `backend-go/db/queries/reports.sql`, `backend-go/internal/report/service.go`, `backend-go/internal/app/app.go`

**Interfaces:**
- Produces:
  - `report.NewAdminService(report.AdminDeps{Pool, Queries, Now, Log}) *report.AdminService`.
  - `ListReports`: lọc `status` (UNSPECIFIED = mọi trạng thái), `target_id`. Báo cáo `open` sắp xếp cũ nhất trước (hàng đợi xử lý); các lọc khác thì mới nhất trước. Trả kèm reporter, target, handled_by (`UserSummary`), note.
  - `ResolveReport`/`DismissReport`: báo cáo không tồn tại thì `NotFound` (`MsgReportNotFound = "Không tìm thấy báo cáo."`); không còn `open` thì `FailedPrecondition` (`MsgReportHandled = "Báo cáo này đã được xử lý."`). Đặt `status`, `handled_at`, `handled_by`, `note`; audit `report.resolve`/`report.dismiss`. Câu `UPDATE` kèm `WHERE status = 'open'` để hai moderator bấm cùng lúc chỉ một người thắng.
  - Followup giai đoạn 3: thay `GetUserByID` trong `ReportPlayer` bằng query `UserExists`. Câu hỏi 4 không đổi code nếu chủ dự án đồng ý giữ nguyên.

- [ ] **Step 1: Viết test hỏng** `TestAdminReports`: liệt kê (thứ tự open cũ nhất trước, lọc theo target), resolve kèm ghi chú, resolve lần hai bị `FailedPrecondition`, dismiss, hai lời gọi song song chỉ một thành công, audit đúng. Phân quyền: player bị từ chối.
- [ ] **Step 2:** Chạy `go test ./internal/report/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối `server.Deps.AdminReport`.
- [ ] **Step 4:** Chạy `go test ./internal/report/ -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(report): hàng đợi báo cáo cho moderator`.

---

### Task 8: AdminCatalogService

**Files:**
- Create: `backend-go/internal/shop/{admin.go,admin_test.go}`
- Modify: `backend-go/db/queries/items.sql`, `backend-go/internal/app/app.go`

**Interfaces:**
- Produces:
  - `shop.NewAdminCatalogService(shop.Deps) *shop.AdminCatalogService`.
  - `ListItems`: mọi vật phẩm, kể cả `enabled = false` và `reward_only`, sắp theo `kind, sort_order, id`.
  - `UpdateItem`: không tồn tại thì `NotFound` (`MsgItemNotFound`). Ghi `name, price, enabled, sort_order`; audit `catalog.update` với before/after đủ 4 field. Không cho tắt vật phẩm `is_default` (`FailedPrecondition`, `MsgDefaultItemRequired = "Không thể tắt vật phẩm mặc định."`).
  - `GetSalesStats`: theo từng vật phẩm, đếm `item_grants` `source = 'purchase'` và tổng `price` (kể cả grant đã thu hồi), kèm tên.

- [ ] **Step 1: Viết test hỏng** `TestAdminCatalog`: liệt kê có cả vật phẩm `reward_only`; đổi giá thì `ListCatalog` của người chơi thấy giá mới; tắt vật phẩm mặc định bị từ chối; thống kê sau 2 lần mua đúng số lượng và tổng điểm; moderator bị `PermissionDenied`.
- [ ] **Step 2:** Chạy `go test ./internal/shop/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối `server.Deps.AdminCatalog`.
- [ ] **Step 4:** Chạy `go test ./internal/shop/ -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(shop): admin sửa vật phẩm và xem doanh số`.

---

### Task 9: AdminSettingsService, bảo trì, banner, siết validate cài đặt

**Files:**
- Create: `backend-go/internal/system/{admin.go,admin_test.go}`
- Modify: `backend-go/internal/settings/{settings.go,settings_test.go}`, `backend-go/internal/system/{controller.go,system_test.go}`, `backend-go/cmd/api/system.go`, `backend-go/internal/app/app.go`, `backend-go/internal/apperr/apperr.go`

**Interfaces:**
- Produces:
  - `settings.Validate(base Snapshot, key string, raw json.RawMessage, rewardOnly []string) (Snapshot, error)`: bản export của `validate`.
  - `settings.Encode(s Snapshot) map[string]json.RawMessage`: mọi key trong `keys`, giá trị JSON đúng định dạng mà parser nhận (round-trip: `Validate(Defaults(), k, Encode(s)[k])` cho ra đúng `s`).
  - `(*settings.Store).Effective(ctx) (map[string]json.RawMessage, error)` = `Encode(Get(ctx))`.
  - Siết validate (followup giai đoạn 2): `time_controls` từ chối `{0,0}` và cặp trùng; `level_rewards` từ chối `null` (nhận `[]`) và level trùng; `season_rewards` nhận `{}`.
  - `system.NewController(store, bus, now, log)` dùng logger được tiêm (followup giai đoạn 3). `SetMaintenance(ctx, enabled, message, by)`: `message == ""` khi tắt thì giữ thông điệp cũ. Kiểm độ dài theo ký tự (test `ệ` × 500 qua, × 501 lỗi). Thêm `(*Controller).Invalidate()` để gọi sau khi ghi.
  - `system.NewAdminSettingsService(system.AdminDeps{Pool, Queries, Store, Controller, Now, Log}) *system.AdminSettingsService`:
    - `GetSettings`: trả mọi key của `Effective` dưới dạng `google.protobuf.Value`, sắp theo key; không trả `maintenance` và `announcement_banner` (đã có `GetSystemStatus`).
    - `UpdateSettings`: từ chối key lạ, key `maintenance`/`announcement_banner` và key trùng (`InvalidArgument`, `MsgSettingInvalidFmt = "Cài đặt %q không hợp lệ."`). Validate **toàn bộ** trên cùng một snapshot trước, rồi upsert tất cả trong một transaction, với một dòng audit `settings.update` cho mỗi key đổi (before/after là JSON). Commit xong thì `Store.Invalidate()`.
    - `SetMaintenance`/`SetBanner`: qua `Controller`, kèm audit `system.maintenance`/`system.banner` (audit ghi trong transaction riêng ngay sau khi `Controller` ghi xong; ghi chú: không nguyên tử với lệnh ghi settings, chấp nhận vì `Controller` dùng chung với CLI). Trả trạng thái mới.

- [ ] **Step 1: Viết test hỏng:**
  - `TestEncodeRoundTrip`, `TestTimeControlsRejectZeroAndDuplicate`, `TestLevelRewardsRejectNullAndDuplicate`, `TestMaintenanceMessageRunes`;
  - `TestUpdateSettingsAtomicReject`: gửi `win_points = 15` cùng `time_controls = [{0,0}]` thì bị `InvalidArgument`, `win_points` vẫn 10, không có audit;
  - `TestUpdateSettingsApplies`: đổi `win_points = 15` thì ván thắng tiếp theo được 15 điểm; đổi `level_rewards` với vật phẩm không phải `reward_only` thì bị từ chối;
  - `TestAdminMaintenance`: admin bật bảo trì, WebSocket nhận `Announcement{maintenance: true}`, `CreateRoom` bị `MsgMaintenance`, audit có `system.maintenance`; tắt không kèm thông điệp thì thông điệp cũ được giữ;
  - `TestGetSettingsOmitsSystemKeys`; moderator bị `PermissionDenied`.
- [ ] **Step 2:** Chạy `go test ./internal/settings/ ./internal/system/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối `server.Deps.AdminSettings`.
- [ ] **Step 4:** Chạy `go test ./internal/settings/ ./internal/system/ ./cmd/... -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(system): AdminSettingsService, bảo trì và banner từ admin, siết validate cài đặt`.

---

### Task 10: Outbox tiến trình và audit log

**Files:**
- Create: `backend-go/internal/progression/{admin.go,admin_test.go}`, `backend-go/internal/audit/{service.go,service_test.go}`
- Modify: `backend-go/db/queries/{progression,audit}.sql`, `backend-go/internal/progression/worker.go`, `backend-go/internal/app/app.go`

**Interfaces:**
- Produces:
  - `progression.MaxAttempts` (export từ `maxAttempts`) và query `ListDueProgressionOutbox` dùng tham số thay cho số 10 viết cứng.
  - `progression.NewAdminService(progression.Deps) *progression.AdminService`:
    - `ListOutbox`: FAILED = `processed_at IS NULL AND attempts >= MaxAttempts`; PENDING = `processed_at IS NULL AND attempts < MaxAttempts`; ALL = mọi dòng. Sắp `created_at DESC`.
    - `RetryOutbox`: dòng không tồn tại thì `NotFound` (`MsgOutboxNotFound = "Không tìm thấy dòng outbox."`); đã xử lý thì `FailedPrecondition` (`MsgOutboxProcessed = "Dòng này đã được xử lý."`). Đặt `attempts = 0, next_attempt_at = now`, giữ `last_error`; audit `progression.retry` (target id `game_id:kind`).
  - Followup giai đoạn 2 thuộc worker này: `FailProgressionOutbox` thêm `AND processed_at IS NULL`; vòng xử lý dừng khi `ctx.Err() != nil` và không gọi `recordFailure` cho lỗi do huỷ context.
  - `audit.NewService(q *store.Queries, log) *audit.Service`, `ListAuditLog`: lọc `actor_id`, `action`, `target_type`, `target_id`, `from`/`to` (from ≤ to, nếu không thì `InvalidArgument`); sắp `created_at DESC, id DESC`; trả `actor` là `UserSummary`; `before`/`after` là `google.protobuf.Value`.

- [ ] **Step 1: Viết test hỏng:**
  - `TestListOutboxFailed`: chèn dòng `attempts = 10` và dòng `attempts = 2`; FAILED chỉ trả dòng đầu, PENDING chỉ trả dòng sau.
  - `TestRetryOutbox`: retry dòng lỗi rồi `Progression.Tick` xử lý được (dùng ván thật có dòng `finish` bị đẩy lên 10 lần thử); retry dòng đã xử lý bị `FailedPrecondition`.
  - `TestWorkerStopsOnCancel`: huỷ context giữa batch thì `attempts` không tăng.
  - `TestListAuditLogFilters`: sau 3 thao tác của 2 admin, lọc theo actor, action, target và khoảng thời gian đều đúng; moderator bị `PermissionDenied`.
- [ ] **Step 2:** Chạy `go test ./internal/progression/ ./internal/audit/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối `server.Deps.AdminProgression` và `server.Deps.AdminAudit`.
- [ ] **Step 4:** Chạy `go test ./internal/progression/ ./internal/audit/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin): xem và thử lại outbox tiến trình, đọc audit log`.

---

### Task 11: Số liệu dashboard và topic `admin`

**Files:**
- Create: `backend-go/internal/admin/{stats.go,stats_worker.go,topics.go,stats_test.go}`, `backend-go/db/queries/admin_stats.sql`
- Modify: `backend-go/internal/realtime/{topics.go,presence.go}`, `backend-go/internal/app/app.go`

**Interfaces:**
- Produces:
  - `realtime.AdminTopic = "admin"`.
  - `realtime.CountOnline(ctx, rdb) (int, error)`: `SCAN` theo `presence:*` (COUNT 1000), đếm key còn tồn tại.
  - `admin.StaffTopics{Inner realtime.TopicLookup; Queries *store.Queries}` cài `realtime.TopicLookup`: trả topic của `Inner`, thêm `AdminTopic` nếu `users.role` là moderator/admin. `app.New` truyền `StaffTopics{Inner: game.TopicLookup{...}}` vào hub.
  - `admin.Live(ctx, deps) (*monarchv1.AdminStats, error)`: online (`CountOnline`), ván `active` (query `CountActiveGames`), hàng đợi (tổng `Queue.Size` qua `Queue.Pools`).
  - `admin.NewStatsService(admin.StatsDeps{Queries, Redis, Queue, Now, Log}) *admin.StatsService`:
    - `GetDashboard` trả `Live`;
    - `GetTimeSeries`: metric phải xác định; `from`/`to` mặc định 30 ngày gần nhất tính đến hôm nay (giờ VN); `to < from` hoặc dài quá 366 ngày thì `InvalidArgument`. Mỗi ngày một `TimePoint` (ngày không có dữ liệu = 0), `day` là 00:00 giờ VN của ngày đó. Query: `users.created_at`; `games` có `status = finished` theo `ended_at`; tổng `delta > 0`; tổng `-delta` với `reason = 'purchase'`. Gom ngày bằng `(ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`.
  - `admin.NewStatsWorker(deps, lock *leader.Lock, interval time.Duration) *admin.StatsWorker` (`interval` 0 = 5 s, khoá `leader:adminstats` TTL 15 s): `Tick` không giữ khoá thì thôi; giữ khoá thì publish `AdminStats` lên `AdminTopic`. Đăng ký trong `app.workers`, có `Name() = "admin stats"`.

- [ ] **Step 1: Viết test hỏng:**
  - `TestStaffGetsAdminTopic`: moderator mở WebSocket, `StatsWorker.Tick` thì nhận `AdminStats` với `online_users ≥ 1`; player mở WebSocket không nhận gì trong 1 giây.
  - `TestDashboardLive`: một ván active và một người trong hàng đợi thì `active_games = 1`, `queue_length = 1`.
  - `TestTimeSeries`: dùng đồng hồ tiêm vào và dữ liệu ở hai ngày VN khác nhau (một mốc 23:30 UTC rơi sang ngày VN hôm sau). Số liệu đúng ngày, ngày trống bằng 0, khoảng 367 ngày bị `InvalidArgument`.
  - `TestStatsWorkerSingleLeader`: hai worker cùng `Tick`, chỉ một bản `AdminStats` được phát.
- [ ] **Step 2:** Chạy `go test ./internal/admin/ -run 'Stats|Dashboard|TimeSeries|AdminTopic' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối `server.Deps.AdminStats` và worker.
- [ ] **Step 4:** Chạy `go test ./internal/admin/ ./internal/realtime/ ./internal/app/ -count=1 -race`. Kỳ vọng PASS (riêng `TestSlowConsumerDoesNotBlockOthers` flaky đã biết thì được chạy lại riêng).
- [ ] **Step 5: Commit** `feat(admin): số liệu dashboard, biểu đồ theo ngày và AdminStats live qua topic admin`.

---

### Task 12: App admin: nền móng (đăng nhập, phân quyền, bảng, realtime)

**Files:**
- Create: `frontend/apps/admin/src/lib/{auth.tsx,role.ts,errors.ts,format.ts}`, `src/realtime/{admin-socket.ts,use-admin-stats.ts}`, `src/components/{data-table.tsx,reason-dialog.tsx,role-gate.tsx,page-header.tsx,toast.tsx}`, `src/components/ui/{dialog,select,badge,textarea,label,tabs}.tsx`, `src/test/render.tsx`, các test `*.test.tsx` tương ứng
- Modify: `src/router.tsx`, `src/App.tsx`, `src/components/layout.tsx`, `src/pages/login.tsx`, `src/index.css`, `package.json`

**Interfaces:**
- Produces:
  - `AuthProvider` + `useAuth(): { me: Me | undefined; role: Role; loading: boolean; login(email, password); logout() }`. Gọi `AccountService.getMe`; `Unauthenticated` thì chuyển tới `/admin/login`. Đăng nhập được nhưng vai trò là player thì hiện trang "Tài khoản này không có quyền quản trị" kèm nút đăng xuất.
  - `hasRole(role: Role, min: Role): boolean` (player < moderator < admin). Bảng điều hướng trong `layout.tsx` khai báo `minRole` cho từng mục, theo đúng bảng `admin.Procedures`; mục không đủ quyền thì ẩn. `RoleGate({min, children})` hiện "Bạn không có quyền xem trang này" khi vào thẳng URL.
  - Router: route con `beforeLoad` kiểm đăng nhập. Thêm route `/progression` (Outbox tiến trình) và các route chi tiết `/users/$id`, `/games/$id`.
  - `errorMessage(err: unknown): string`: `ConnectError` thì dùng `rawMessage` (server đã trả tiếng Việt), lỗi khác thì "Đã có lỗi, vui lòng thử lại.".
  - `DataTable<T>({columns, data, page, pageSize, total, onPageChange, loading, empty})`: TanStack Table, phân trang phía server, hiện "Trang x / y".
  - `ReasonDialog({title, description, confirmLabel, requireReason, extra?, onConfirm(reason)})`: bắt buộc nhập lý do khi `requireReason`, nút xác nhận bị khoá khi đang gửi.
  - `connectAdminSocket(transport, onStats, onState)`: gọi `RealtimeService.issueTicket`, mở `ws(s)://<host>/ws?ticket=…`, parse từng khung bằng `fromJson(ServerEventSchema, …)`, gọi `onStats` khi payload là `adminStats`. Reconnect với backoff `[1000, 2000, 5000, 10000]` ms. Trả hàm đóng.
  - `useAdminStats(): { stats: AdminStats | undefined; live: boolean }`: lấy `AdminStatsService.getDashboard` lần đầu, sau đó cập nhật từ socket.
  - `formatDateTime`, `formatDate`, `formatNumber` theo `vi-VN`, múi giờ `Asia/Ho_Chi_Minh`.
  - Theme tối dùng token `--mk-*` của `@monarch/ui/tokens.css`, giống app web.
  - `src/test/render.tsx`: `renderAdmin(path, transport, {role})` dựng router với transport giả từ `createRouterTransport`.

- [ ] **Step 1: Viết test hỏng:**
  - `login.test.tsx`: gửi form gọi `AuthService.login` rồi chuyển về Dashboard; sai mật khẩu hiện thông điệp server;
  - `guard.test.tsx`: chưa đăng nhập thì về login; player thấy trang không có quyền; moderator không thấy mục "Cài đặt", "Cửa hàng", "Audit log", "Outbox tiến trình";
  - `data-table.test.tsx`: bấm "Trang sau" gọi `onPageChange(2)`;
  - `reason-dialog.test.tsx`: nút bị khoá khi lý do rỗng;
  - `admin-socket.test.ts`: dùng WebSocket giả, khung `adminStats` gọi `onStats`; đóng bất thường thì kết nối lại sau 1 giây (fake timers).
- [ ] **Step 2:** Chạy `cd frontend && pnpm --filter @monarch/admin test`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `cd frontend && pnpm --filter @monarch/admin test && pnpm --filter @monarch/admin typecheck && pnpm --filter @monarch/admin build`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin-ui): đăng nhập có kiểm vai trò, điều hướng theo quyền, bảng dữ liệu, socket admin`.

---

### Task 13: App admin: Dashboard

**Files:**
- Modify: `frontend/apps/admin/src/pages/dashboard.tsx`
- Create: `frontend/apps/admin/src/pages/dashboard.test.tsx`

**Interfaces:**
- Consumes: `useAdminStats`, `formatNumber` (Task 12).
- Produces: 3 thẻ live (Đang online, Ván đang chơi, Đang chờ ghép) có chấm "Live" khi socket đang mở. 4 biểu đồ Recharts từ `getTimeSeries`: Đăng ký mới và Ván mỗi ngày (cột), Điểm phát ra và Điểm tiêu đi (đường, chung trục). Bộ chọn khoảng 7/30/90 ngày. Bỏ dữ liệu giả.

- [ ] **Step 1: Viết test hỏng** `dashboard.test.tsx`: transport giả trả `getDashboard{online_users: 12}` thì thẻ hiện "12"; đổi sang 7 ngày thì `getTimeSeries` được gọi với khoảng 7 ngày.
- [ ] **Step 2:** Chạy `pnpm --filter @monarch/admin test`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy test + typecheck. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin-ui): dashboard số liệu live và biểu đồ`.

---

### Task 14: App admin: Người dùng

**Files:**
- Create: `frontend/apps/admin/src/pages/users/{users-page.tsx,user-detail.tsx,user-actions.tsx,users.test.tsx}`
- Modify: `src/router.tsx`

**Interfaces:**
- Consumes: `DataTable`, `ReasonDialog`, `RoleGate`, `hasRole` (Task 12).
- Produces:
  - Danh sách: ô tìm (debounce 300 ms), lọc vai trò và "Chỉ người bị khoá"; cột Tên, Email, Vai trò, Điểm, Elo blitz, Trạng thái (badge "Bị khoá đến …"/"Vĩnh viễn"), Ngày tạo. Bấm dòng thì mở `/users/$id`.
  - Chi tiết, chia tab: Tổng quan (Elo 3 thể thức, level/XP, điểm, email đã xác minh, lần cuối hoạt động), Giao dịch điểm, Phiên đăng nhập (IP, trình duyệt, thời điểm), Báo cáo, Lịch sử khoá, Ván gần đây (`AdminGameService.listGames` theo `user_id`, bấm mở `/games/$id`).
  - Nút thao tác (ẩn khi không đủ quyền, hoặc khi target có vai trò ≥ mình): Khoá (chọn 1 giờ/24 giờ/7 ngày/30 ngày/vĩnh viễn/tuỳ chọn ngày), Mở khoá, Đăng xuất mọi phiên. Riêng admin có thêm: Cộng/trừ điểm, Reset Elo (chọn thể thức), Xác minh email, Đổi vai trò. Mọi thao tác qua `ReasonDialog`; thành công thì invalidate `getUser` và hiện toast.

- [ ] **Step 1: Viết test hỏng** `users.test.tsx`: gõ tìm thì `listUsers` nhận `query`; khoá 24 giờ gửi `banUser` với `until` ≈ now + 24h và lý do đã nhập; moderator không thấy nút "Cộng/trừ điểm"; moderator mở hồ sơ admin không thấy nút "Khoá".
- [ ] **Step 2–4:** Chạy test, cài đặt, chạy lại test + typecheck. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin-ui): tìm người dùng, hồ sơ và thao tác kiểm duyệt`.

---

### Task 15: App admin: Ván đấu

**Files:**
- Create: `frontend/apps/admin/src/pages/games/{games-page.tsx,game-detail.tsx,replay-board.tsx,games.test.tsx}`
- Modify: `src/router.tsx`, `frontend/apps/admin/package.json` (thêm `chess.js`)

**Interfaces:**
- Produces:
  - Danh sách: lọc trạng thái, thể thức rated, kiểu kết thúc, ô tìm (mã phòng hoặc tên). Cột: Trắng, Đen, Thể thức, Rated, Trạng thái, Kết quả, Kết thúc, Bắt đầu.
  - `ReplayBoard({moves})`: bàn 2D 8×8 vẽ bằng ký tự quân Unicode trên lưới CSS (không dùng `chess-ui`), dựng lại thế cờ bằng `chess.js` từ danh sách SAN. Có nút đầu/lùi/tới/cuối, phím ←/→, và danh sách nước đi có thể bấm để nhảy tới. Ô có `aria-label` (ví dụ "e4: tốt trắng").
  - Chi tiết: thông tin ván, đồng hồ cuối, `ReplayBoard`, nút "Tải PGN" (gọi `exportPgn`, tải file `monarch-<id>.pgn`). Nút "Huỷ ván" khi `waiting`/`active`; nút "Annul" khi `finished` và chưa annul. Cả hai qua `ReasonDialog`. Ván `active` tự gọi lại `getGame` mỗi 5 giây (theo dõi live).

- [ ] **Step 1: Viết test hỏng** `games.test.tsx`: `ReplayBoard` với `["e4","e5","Nf3"]`, sau khi tới cuối thì ô f3 có `aria-label` "f3: mã trắng"; nút Annul gọi `annulGame` với lý do; ván `active` không hiện nút Annul.
- [ ] **Step 2–4:** Chạy test, cài đặt, chạy lại test + typecheck + build. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin-ui): danh sách ván, xem lại nước đi, PGN, huỷ và annul`.

---

### Task 16: App admin: Báo cáo, Audit log, Outbox tiến trình

**Files:**
- Create: `frontend/apps/admin/src/pages/{reports,audit,progression}/*.tsx` kèm test
- Modify: `src/router.tsx`

**Interfaces:**
- Produces:
  - **Báo cáo:** tab Đang mở / Đã xử lý / Đã bỏ qua. Mỗi dòng: người báo cáo, người bị báo cáo (link hồ sơ), lý do, chi tiết, link ván nếu có, thời điểm. Nút "Đã xử lý" và "Bỏ qua" mở dialog ghi chú (tuỳ chọn), và nút "Khoá người này" mở luôn dialog khoá của Task 14 (component `BanDialog` được tách ra để dùng lại).
  - **Audit log:** lọc theo người làm (ô nhập id hoặc chọn từ hồ sơ), action (select theo danh sách hằng ở Task 2), loại và id đối tượng, khoảng ngày. Bấm dòng thì mở khung so sánh before/after (JSON định dạng đẹp).
  - **Outbox tiến trình:** tab Lỗi / Đang chờ / Tất cả. Cột: ván (link), loại, số lần thử, lỗi cuối, lần thử tới. Nút "Thử lại" qua `ReasonDialog` (lý do tuỳ chọn).

- [ ] **Step 1: Viết test hỏng:** bấm "Đã xử lý" gọi `resolveReport` với ghi chú; lọc action trên trang audit gửi `listAuditLog{action}`; "Thử lại" gọi `retryOutbox{game_id, kind}`.
- [ ] **Step 2–4:** Chạy test, cài đặt, chạy lại test + typecheck. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin-ui): hàng đợi báo cáo, audit log, outbox tiến trình`.

---

### Task 17: App admin: Cửa hàng và Cài đặt (gồm thưởng level và mùa)

**Files:**
- Create: `frontend/apps/admin/src/pages/{shop,settings}/*.tsx` kèm test
- Modify: `src/router.tsx`

**Interfaces:**
- Produces:
  - **Cửa hàng:** bảng vật phẩm theo loại, sửa tại chỗ tên/giá/bật-tắt/thứ tự, lưu từng dòng qua `updateItem` (badge "Chỉ phần thưởng", "Mặc định"). Bên cạnh là biểu đồ cột doanh số theo điểm (`getSalesStats`).
  - **Cài đặt**, chia tab, mỗi tab có nút "Lưu" gửi một `updateSettings` với các key của tab đó, kèm lý do tuỳ chọn:
    - *Ván đấu:* danh sách thể thức (thêm/xoá dòng phút + giây cộng thêm, chặn trùng và 0+0 ngay trên form), `first_move_timeout_seconds`, `disconnect_timeout_seconds`, `room_expiry_minutes`;
    - *Điểm và Elo:* `win_points`, `daily_win_points_cap`, `elo_daily_games_per_opponent`;
    - *Ghép trận:* 5 key `mm_*`;
    - *Tiến trình:* `xp_*`, `daily_xp_cap`, `rank_*`, `season_min_games`;
    - *Thưởng level:* bảng (level, vật phẩm). Select vật phẩm chỉ liệt kê vật phẩm `reward_only` lấy từ `AdminCatalogService.listItems`. Chặn level trùng và level < 2;
    - *Thưởng mùa:* 5 bậc (Mã, Tượng, Xe, Hậu, Vua), mỗi bậc chọn một vật phẩm `reward_only` hoặc "Không có";
    - *Hệ thống:* công tắc bảo trì kèm thông điệp (`setMaintenance`) và banner (`setBanner`), hiện trạng thái hiện tại từ `SystemService.getSystemStatus`. Bật bảo trì cần xác nhận lần hai.
  - Form đọc giá trị từ `getSettings` (JSON `Value`) và chuyển kiểu bằng các hàm thuần trong `settings/codec.ts` (`decodeTimeControls`, `encodeTimeControls`, `decodeLevelRewards`, …), có test riêng.

- [ ] **Step 1: Viết test hỏng:** `codec.test.ts` round-trip các key; lưu tab Thưởng level gửi `updateSettings` với `level_rewards` đúng JSON; thêm thể thức trùng thì nút Lưu bị khoá kèm thông báo; bật bảo trì gọi `setMaintenance{enabled: true, message}` sau khi xác nhận.
- [ ] **Step 2–4:** Chạy test, cài đặt, chạy lại test + typecheck + build. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(admin-ui): cửa hàng, cài đặt, thưởng level và mùa, bảo trì và banner`.

---

### Task 18: Smoke, tài liệu và chốt giai đoạn

**Files:**
- Modify: `backend-go/internal/smoke/smoke_test.go`, `docs/superpowers/plans/2026-11-26-monarch-go-platform-roadmap.md`, `docs/superpowers/plans/2026-11-27-phase-2-followups.md`, `docs/superpowers/plans/2026-11-27-phase-3-followups.md`
- Create: `docs/superpowers/plans/2026-11-27-phase-4-followups.md`

- [ ] **Step 1:** Thêm `TestSmokeAdmin` (chạy khi có cờ `-admin-email` và `-admin-password`):
  - admin đăng nhập; `GetDashboard` không lỗi; WebSocket của admin nhận `AdminStats` trong 10 giây;
  - tạo 2 tài khoản, chơi một ván ngắn (chiếu hết nhanh), `AnnulGame` thì điểm của người thắng về 0 và `GetGame` có termination `ANNULLED`;
  - `BanUser` một tài khoản 1 giờ thì `GetMe` của tài khoản đó trả `PermissionDenied`, `UnbanUser` thì đăng nhập lại được;
  - `SetMaintenance(true)` thì `GetSystemStatus` báo bảo trì, rồi `SetMaintenance(false)`;
  - `ListAuditLog` có đủ `game.annul`, `user.ban`, `user.unban`, `system.maintenance`.
- [ ] **Step 2:** Dựng stack Docker riêng (không đụng project `monarch-dev`):
  - `docker compose -f deploy/compose.dev.yaml -p monarch-p4` với file override đổi port (ví dụ API 18080, Postgres 15432, Redis 16379, Mailpit 18025, web 15173, admin 15174, metrics 19090) và `PUBLIC_ORIGINS` tương ứng;
  - chạy migrate + seed của project đó, tạo admin bằng `api admin create`;
  - chạy smoke với `-base=http://localhost:18080 -mailpit=http://localhost:18025 -admin-email=… -admin-password=…`;
  - mở `http://localhost:15174/admin/`, đăng nhập và đi qua từng khu vực bằng trình duyệt;
  - dọn stack bằng `down -v` của đúng project `monarch-p4`.
- [ ] **Step 3:** Cập nhật tài liệu:
  - roadmap: đánh dấu giai đoạn 4 "(đã xong)" sau khi qua review;
  - followups giai đoạn 2 và 3: gạch các mục đã xử lý;
  - followups giai đoạn 4: ghi việc tồn đọng từ các lượt review;
  - ghi chú cho lúc merge: proto đổi ở `admin_*.proto`, `report.proto`, file mới `admin_progression.proto`, nên branch `web_community` cần `make gen`.
- [ ] **Step 4:** Chạy `make gen && git diff --exit-code` và `make test`. Kỳ vọng PASS. Review cả branch bằng Opus; sửa mọi lỗi được xác nhận, rồi chạy lại Step 4 và smoke.
- [ ] **Step 5: Commit** `test(smoke): luồng admin; docs: chốt giai đoạn 4`. Báo HEAD cho phiên gốc; không tự merge vào `develop`.
