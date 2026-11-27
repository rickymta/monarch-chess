# Giai đoạn 3: Ghép trận và cộng đồng. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người chơi vào hàng đợi theo thể thức và được ghép với đối thủ gần Elo. Khách chưa đăng nhập xem được ván live và bảng xếp hạng (Elo và rank theo mùa). Người chơi báo cáo được người khác. Admin bật được chế độ bảo trì và banner thông báo, phát qua topic `system`. Toàn bộ việc tồn đọng bắt buộc của giai đoạn 2 được xử lý trước.

**Architecture:**
- Tầng realtime được gia cố: presence chia stripe và có timeout. Có thêm kết nối khách (vé không gắn user) và lệnh điều khiển theo từng kết nối (`watch_conn`/`unwatch_conn`) để xem ván.
- Package mới `internal/platform/leader` cấp khoá leader trên Redis. Worker ghép trận và abandon watcher chỉ chạy trên instance đang giữ khoá. Sweeper vẫn dùng `SKIP LOCKED`.
- `internal/matchmaking` gồm 4 phần: hàng đợi Redis có script Lua nguyên tử, hàm ghép cặp thuần (test bằng bảng), `MatchmakingService` và worker. Ván được tạo bằng `game.Service.StartMatch`, dùng lại phần loadout và `GameStarted`/`JoinTopic` của phòng riêng.
- `internal/leaderboard` (cache Redis 60 giây), `internal/report` và `internal/system` (bảo trì, banner, `SystemService.GetSystemStatus`).
- Mọi thay đổi schema nằm trong một migration `00006_matchmaking_community.sql`, do Task 1 tạo và các task sau nối thêm.

**Tech Stack:** giữ nguyên giai đoạn 2 (Go 1.27, connect-go, pgx/v5 + sqlc, goose, go-redis v9, coder/websocket, protovalidate, testcontainers-go). Không thêm dependency.

**Spec:**
- `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`: các mục 8.4 (khán giả, `system`), 8.6, 8.7 (bảng xếp hạng), 8.9, mục 9 (báo cáo, chế độ bảo trì, banner); các quyết định 12.9 (snapshot hàng đợi trong `GetMe`) và 12.13 (khách xem ván live và bảng xếp hạng).
- `docs/superpowers/specs/2026-11-27-progression-design.md`: bảng xếp hạng rank theo mùa.
- Việc tồn đọng: `docs/superpowers/plans/2026-11-27-phase-2-followups.md`, mục "Phải làm trước hoặc ngay đầu giai đoạn 3" và "Từ review cuối giai đoạn 2".
- Ghi chú bàn giao và nhật ký phán quyết: `docs/superpowers/plans/2026-11-27-phase-3-handover.md`.

## Quyết định sản phẩm (chủ dự án chốt ngày 2026-11-27)

1. **Chiếu hết sớm (ply < 20)** vẫn được điểm thắng, XP và điểm rank như cũ. Không đổi gì.
2. **Hòa thỏa thuận khi ply < 20** thì không bên nào được XP. Các kiểu hòa khác giữ nguyên.
3. **Chống farm Elo:** mỗi cặp đối thủ chỉ được tối đa **3** ván tính Elo mỗi ngày (giờ Việt Nam) trên mỗi thể thức. Áp cho mọi ván rated, cả phòng riêng lẫn ghép trận. Vượt mức thì ván vẫn là rated nhưng Elo không đổi: không ghi `rating_changes`, không tăng `ratings.games`, delta trong `GameEnded` bằng 0. Admin chỉnh được qua key `elo_daily_games_per_opponent`.
4. **`FOR NO KEY UPDATE`:** làm ngay trong giai đoạn này (Task 1).

## Quyết định do người lập kế hoạch tự chốt (chủ dự án kiểm tra giúp)

- **Đổi hàng đợi:** gọi `JoinQueue` khi đang ở hàng đợi khác thì chuyển sang hàng đợi mới. Gọi lại đúng hàng đợi cũ thì giữ nguyên thời điểm vào hàng.
- **Ván phòng riêng** không hiện trong `ListLiveGames`, nhưng vẫn xem được bằng id ván (qua link). `ListLiveGames` chỉ liệt kê ván ghép trận (`games.source = 'queue'`).
- **Quyền xem `GetGame`:** công khai, cả với khách. Ván `waiting` chỉ người chơi trong ván xem được, người khác nhận `NotFound`. Mã phòng chỉ hiện cho người chơi khi ván đang chờ (giữ nguyên `toProto`).
- **Người trong hàng đợi bị mất kết nối:** worker loại người đã vào hàng ≥ 10 giây mà không còn presence, để không tạo ván với người đã đi.
- **Bật bảo trì:** worker xoá sạch mọi hàng đợi và gửi `QueueStatus{in_queue:false}`. Ván đang chơi vẫn tiếp tục.
- **Bảng xếp hạng mùa:** tính người có ≥ 1 ván rank trong mùa hiện tại và không bị khoá.
- **Bật/tắt bảo trì và banner** trong giai đoạn này qua lệnh CLI `api system …`. Giai đoạn 4 gọi lại cùng hàm `system.Controller` từ `AdminSettingsService`.

## Global Constraints

### Repo và quy trình
- Code nằm ở worktree `.claude/worktrees/matchmaking-community-12bd7a`, branch `feature/quandh/matchmaking_community`, tách từ `develop` @ `98753e3`. Không push. Tuyệt đối không push remote `openai`.
- **Không sửa `frontend/apps/web/**`** (một session khác đang làm frontend người chơi). Sinh lại `frontend/packages/api/src/gen` bằng `make gen` thì được. Ghi chú cho lúc merge: branch frontend cần chạy `make gen-ts`.
- Không sửa `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `backend-go/db/migrations/00002_asset_catalog.sql`, target `seed`, hay code cũ (`backend/`, `dist/`, `drizzle/`, `package.json`, `.openai/`).
- Text cho người dùng bằng tiếng Việt, đặt trong `internal/apperr`. Code và comment bằng tiếng Anh. Không lộ lỗi nội bộ ra client.

### Chiều dữ liệu, transaction, thời gian (giữ nguyên giai đoạn 2)
- Client gửi lệnh qua Connect, WebSocket chỉ để server đẩy về. `WatchGame`/`UnwatchGame` là RPC Connect, hub chỉ nhận lệnh qua kênh điều khiển Redis.
- Chỉ publish sau khi commit. Publish lỗi thì ghi log, không rollback và không trả lỗi cho client.
- **Thứ tự khoá:** dòng `games`, rồi `users` theo id tăng dần, rồi `ratings` theo `user_id` tăng dần. `StartMatch` chưa có dòng games nên chỉ khoá `users` tăng dần. Mọi khoá dòng dùng `FOR NO KEY UPDATE` (sau Task 1), riêng `SKIP LOCKED` giữ nguyên.
- Mọi thời điểm lấy từ `now func() time.Time` tiêm vào và truyền vào SQL thành tham số, không dùng `now()` của SQL. Thời gian trong script Redis của hàng đợi (`joined_ms`) cũng lấy từ đồng hồ Go truyền vào ARGV.
- Không đọc settings trong lúc đang giữ khoá dòng: lấy snapshot trước `Begin`.

### Giá trị cố định
- **Ghép trận** (settings, admin chỉnh được):
  - `mm_initial_range` = **100**, `mm_range_step` = **50**, `mm_range_step_seconds` = **5**, `mm_any_after_seconds` = **30**, `mm_rematch_cooldown_seconds` = **120**;
  - worker chạy mỗi **500 ms**;
  - loại người offline sau **10 giây** trong hàng;
  - gửi `QueueStatus` định kỳ mỗi **5 giây** chờ;
  - khoảng Elo của người chờ lâu hơn: `w = initial + step × floor(waited / step_seconds)`, không giới hạn khi `waited ≥ any_after`;
  - màu: mỗi người tính `balance = số ván trắng − số ván đen` trong **10** ván gần nhất đã bắt đầu; người có `balance` nhỏ hơn cầm trắng, bằng nhau thì tung đồng xu.
- **Chống farm Elo:** `elo_daily_games_per_opponent` = **3** (tối thiểu 1).
- **Bảng xếp hạng:**
  - Elo: top **100** mỗi thể thức, cần ≥ **10** ván và `ratings.updated_at` trong **30 ngày**, bỏ người đang bị khoá;
  - mùa: top **100** của mùa đang active, cần ≥ 1 ván;
  - cache Redis **60 giây**;
  - sắp xếp: Elo giảm dần, rồi số ván giảm dần, rồi `user_id` (rank theo mùa tương tự với `points`).
- **Khán giả:** mỗi kết nối xem tối đa **3** ván cùng lúc.
- **Báo cáo:** `details` tối đa **1000** ký tự. Mỗi bộ (người báo cáo, người bị báo cáo, ván) chỉ có một báo cáo `open`.
- **Banner:** tối đa **500** ký tự. Thông điệp bảo trì tối đa **500** ký tự.
- **Rate rule mới** (theo user, khách thì theo IP):

  | RPC | Giới hạn |
  |---|---|
  | `MakeMove` | 120/phút |
  | `GetGame` | 120/phút |
  | `Resign` | 10/phút |
  | `Abort` | 10/phút |
  | `RespondDraw` | 20/phút |
  | `JoinQueue` | 30/phút |
  | `LeaveQueue` | 30/phút |
  | `WatchGame` | 60/phút |
  | `UnwatchGame` | 60/phút |
  | `ReportPlayer` | 10/giờ |
  | `IssueTicket` (khách) | 30/phút theo IP |
- **Leader lock:** TTL = max(2 s, 3 × chu kỳ worker), làm mới mỗi tick.
- **Presence:** 16 stripe theo user id, mỗi lần ghi presence có timeout **2 giây**.

### Test và sinh code
- Test cần Docker gắn `if testing.Short() { t.Skip(...) }`. Worker trong test bị tắt và được gọi `Tick` trực tiếp.
- RED phải là assertion thật, không chỉ là lỗi biên dịch, khi có thể.
- `make gen` phải idempotent: chạy xong `git diff --exit-code` sạch.
- Chốt giai đoạn bằng `make test` và `make smoke` trên stack Docker dev (xoá khoá `rl:*` trong Redis dev nếu bị giới hạn đăng ký).

## Review Focus

1. **Một người gọi `JoinQueue` ở hai tab hoặc hai instance, hoặc vừa vào hàng đợi vừa tạo phòng riêng:** không bao giờ có hai ván đang chơi cho cùng một người. Người đã có ván thì không được ghép, và đối thủ của họ được trả lại hàng đợi với thời điểm vào hàng cũ. → `TestJoinQueueTwiceSingleEntry`, `TestMatchSkipsUserWithActiveGame` (Task 8)
2. **Hai instance cùng chạy worker ghép trận,** hoặc khoá leader vừa chuyển tay: mỗi người chỉ vào đúng một ván. → `TestTwoWorkersNoDoubleMatch` (Task 8), `TestLeaderSingleHolder` (Task 3)
3. **Người trong hàng đợi đóng tab hoặc mất mạng:** sau 10 giây họ không còn được ghép. Đối thủ không bị kẹt trong một ván sẽ bị huỷ vì không ai đi nước đầu. → `TestOfflineQueuedUserDropped` (Task 8)
4. **`WatchGame` với `connection_id` của người khác,** hoặc kết nối nằm ở instance khác: chỉ kết nối của chính người gọi (khách thì chỉ kết nối khách) được đăng ký, và đúng instance áp dụng lệnh. → `TestWatchForeignConnectionIgnored`, `TestWatchAcrossInstances` (Task 4)
5. **Bật bảo trì khi đang có người chờ và ván đang chơi:** hàng đợi được xoá, `JoinQueue`/`CreateRoom`/`JoinRoom` bị từ chối bằng thông điệp tiếng Việt, ván đang chơi vẫn đi nước và kết thúc bình thường, client nhận `Announcement` trên `system`. → `TestMaintenanceClearsQueueKeepsGames` (Task 9)

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `backend-go/db/migrations/00006_matchmaking_community.sql` | `games.source`, index ván live, index `rating_changes(user_id, created_at)`, bảng `reports` |
| `backend-go/db/queries/{games,ratings,settings,leaderboard,reports}.sql` | Query mới; khoá chuyển sang `FOR NO KEY UPDATE` |
| `backend-go/internal/realtime/*` | Presence stripe + timeout, kết nối khách, lệnh `watch_conn`/`unwatch_conn` |
| `backend-go/internal/platform/leader/` | Khoá leader trên Redis |
| `backend-go/internal/game/*` | Kiểm tra chỗ ngồi trước khi khoá, abandon watcher sửa lỗi + leader, sweeper backoff, `StartMatch`, `ListLiveGames`, `WatchGame`/`UnwatchGame`, `GetGame` công khai, chặn khi bảo trì, giới hạn Elo theo cặp |
| `backend-go/internal/progression/{rules,rollover}.go` | XP hòa thỏa thuận sớm; tick đầu ngay khi `Run` |
| `backend-go/internal/settings/settings.go` | Key ghép trận, bảo trì, banner, giới hạn Elo; `Store.Set` |
| `backend-go/internal/system/` | `Controller` (bảo trì, banner, phát `system`), `SystemService` |
| `backend-go/internal/matchmaking/` | `queue.go` (Redis), `pair.go` (thuần), `service.go`, `worker.go` |
| `backend-go/internal/leaderboard/` | `LeaderboardService` + cache |
| `backend-go/internal/report/` | `ReportService` |
| `backend-go/cmd/api/system.go` | Lệnh `api system maintenance on|off`, `api system banner` |
| `proto/monarch/v1/{common,account,matchmaking,leaderboard,realtime,report,admin_game,system}.proto` | Thay đổi ở từng task |
| `backend-go/internal/testenv/{player,api}.go` | Client mới, khách, `WithSecondInstance` |
| `backend-go/internal/smoke/smoke_test.go` | Luồng ghép trận và xem ván live |

---

### Task 1: Khoá dòng, kiểm tra chỗ ngồi, rate rule, migration nền

**Files:**
- Create: `backend-go/db/migrations/00006_matchmaking_community.sql`
- Modify: `backend-go/db/queries/{games,points,progression,ratings}.sql`, `backend-go/internal/game/{actions,move,service}.go`, `backend-go/internal/ratelimit/interceptor.go`, `backend-go/internal/progression/rollover.go`, `proto/monarch/v1/{admin_game,report}.proto`, `backend-go/db/migrations/migrations_test.go`
- Test: `backend-go/internal/game/{actions_test,move_test,outcome_test}.go`, `backend-go/internal/ratelimit/interceptor_test.go`, `backend-go/internal/progression/rollover_test.go`

**Interfaces:**
- Produces:
  - migration 00006 (phần đầu):
    - `games.source text NOT NULL DEFAULT 'room' CHECK (source IN ('room','queue'))`;
    - `CREATE INDEX games_live_idx ON games(started_at DESC, id) WHERE status = 'active' AND source = 'queue'`;
    - `CREATE INDEX rating_changes_user_created_idx ON rating_changes(user_id, created_at)`;
    - Down xoá ngược lại.
  - `LockGameByID`, `LockGameByCode`, `LockUserRow`, `LockUser`, `LockSeasonUsers`, `LockRating`, `LockSeasonRank`, khoá `seasons` theo id: dùng `FOR NO KEY UPDATE`. `LockExpiredGame` thành `FOR NO KEY UPDATE SKIP LOCKED`.
  - `(*Service).seatOf(ctx, id uuid.UUID, me uuid.UUID) (chessrules.Color, error)`: đọc `GetGameByID` không khoá. Trả `NotFound` (`MsgGameNotFound`) hoặc `PermissionDenied` (`MsgNotAPlayer`) trước mọi `LockGameByID` trong `MakeMove`, `Resign`, `OfferDraw`, `RespondDraw`, `Abort`. Chỗ ngồi không đổi sau khi ván bắt đầu nên đọc không khoá là an toàn; người vào phòng đang chờ dùng `JoinRoom`, không đi qua đường này.
  - Rate rule theo bảng ở Global Constraints. Rule của `IssueTicket` đổi sang `byUserOrIP`.
  - `admin_game.proto`: mọi field `game_id` có `(buf.validate.field).string.uuid = true`. `report.proto`: `ReportPlayerRequest.user_id` có rule uuid; `game_id` có rule uuid kèm `ignore = IGNORE_IF_ZERO_VALUE`; `reason` có `enum = {defined_only: true, not_in: [0]}`; `details` có `max_len = 1000`.
  - `RolloverWorker.Run` gọi `Tick` một lần ngay khi bắt đầu, trước ticker.

- [ ] **Step 1: Viết test hỏng:**
  - `TestNonPlayerCannotLockGame`: người ngoài gọi `Resign` trên ván đang chơi trong khi một transaction khác đang giữ `FOR NO KEY UPDATE` dòng games đó. Kỳ vọng trả `PermissionDenied` trong vòng 500 ms, không bị chặn chờ khoá.
  - `TestNonPlayerOnExpiredGameDoesNotEnd`: ván đã quá hạn chót, người ngoài gọi `MakeMove`. Kỳ vọng nhận `PermissionDenied` và ván vẫn `active` (sweeper mới là bên kết thúc ván).
  - `TestResignAlwaysLoss` (trong `outcome_test.go`): `resignOutcome(White)` cho `0-1`, `resignOutcome(Black)` cho `1-0`. Thêm ca tích hợp: đen chỉ còn vua mà trắng đầu hàng thì kết quả vẫn `0-1`, không phải hòa.
  - `TestGameRateRules`: bật `WithRateLimit()`, gọi `Resign` 11 lần trong một phút. Lần thứ 11 trả `ResourceExhausted`.
  - `TestRolloverRunTicksImmediately`: tạo mùa đã hết hạn, `Run` với chu kỳ 1 giờ. Mùa bị đóng trong vòng 2 giây.
  - `TestMigrationsUpDownUp` hiện có phải qua với 00006.
- [ ] **Step 2:** Chạy `cd backend-go && go test ./internal/game/ ./internal/ratelimit/ ./internal/progression/ ./db/... -count=1`. Kỳ vọng các test mới FAIL.
- [ ] **Step 3: Cài đặt** theo Interfaces, rồi chạy `make gen`.
- [ ] **Step 4:** Chạy `cd backend-go && go test ./... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `fix(game): khoá FOR NO KEY UPDATE, kiểm tra chỗ ngồi trước khi khoá, rate rule cho thao tác ván`.

---

### Task 2: Presence chia stripe, timeout và mã đóng khi tắt

**Files:**
- Modify: `backend-go/internal/realtime/{hub,ws}.go`
- Test: `backend-go/internal/realtime/realtime_test.go`

**Interfaces:**
- Produces:
  - `HubOptions.PresenceTimeout time.Duration` (mặc định 2 s). Mọi lời gọi script presence chạy với `context.WithTimeout(context.WithoutCancel(ctx), PresenceTimeout)`.
  - `presMu` thay bằng `presMu [16]sync.Mutex`, chọn stripe bằng `id[15] & 15`. Bất biến cũ giữ nguyên: stripe được lấy trước `mu`.
  - `presenceLoop` dùng timeout cho từng user, nên một lần Redis treo chỉ trễ tối đa 2 giây.
  - `addConnTopics` và `register` gặp `errShuttingDown` thì đóng bằng 1001 (`StatusGoingAway`), không dùng 1011.
  - `(*Hub).PresenceScore(ctx, userID) (time.Time, bool, error)`: chỉ dùng cho test, đọc score của member của chính hub.

- [ ] **Step 1: Viết test hỏng:**
  - `TestPresenceRefreshExtendsScore`: `PresenceTTL: 2s, PresenceRefresh: 200ms`. Sau 1 giây, score nằm trong khoảng `[now+1.5s, now+2.2s]` theo đồng hồ Redis.
  - `TestRegisterNotBlockedBySlowPresence`: helper chỉ dùng cho test `holdPresenceStripe(h *Hub, id uuid.UUID) (release func())` (đặt trong `export_test.go`) giữ stripe của user U1. User U2, chọn sao cho `U2[15]&15 != U1[15]&15`, kết nối và nhận `hello` trong vòng 1 giây. U1 kết nối trong lúc stripe bị giữ chỉ nhận `hello` sau khi `release`.
  - `TestShutdownCloseCode`: hub đang tắt thì kết nối mới bị đóng bằng 1001.
- [ ] **Step 2:** Chạy `go test ./internal/realtime/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `go test ./internal/realtime/ -count=1 -race`. Kỳ vọng PASS (test flaky đã biết `TestSlowConsumerDoesNotBlockOthers` được phép chạy lại riêng).
- [ ] **Step 5: Commit** `fix(realtime): presence chia stripe, có timeout, đóng 1001 khi tắt`.

---

### Task 3: Khoá leader và abandon watcher

**Files:**
- Create: `backend-go/internal/platform/leader/leader.go`, `backend-go/internal/platform/leader/leader_test.go`
- Modify: `backend-go/internal/game/{abandon,sweeper,actions,finish}.go`, `backend-go/internal/app/app.go`
- Test: `backend-go/internal/game/{abandon_test,sweeper_test}.go`

**Interfaces:**
- Produces:
  - `leader.New(rdb *redis.Client, key string, ttl time.Duration) *leader.Lock`. Token ngẫu nhiên cho mỗi `Lock`.
  - `(*Lock).Acquire(ctx) (bool, error)`: một script Lua. Nếu `GET key == token` thì `PEXPIRE`, nếu chưa có ai giữ thì `SET NX PX`; trả true khi mình đang giữ.
  - `(*Lock).Release(ctx) error`: chỉ xoá khi token khớp.
  - Abandon watcher:
    - nhận `*leader.Lock` (khoá `leader:abandon`). `Tick` không giữ khoá thì trả nil ngay;
    - `Run` gọi `Release` khi dừng.
  - Hai loại khoá Redis của abandon watcher:
    - `game:presence:{gid}:{side}` ghi trạng thái để phát sự kiện, áp dụng ở **mọi ply**. Từ ply 0 trở đi, offline thì phát `OpponentPresence(offline)` và online lại thì phát `online`;
    - `game:offline:{gid}:{side}` là mốc bắt đầu đếm xử thua, chỉ đặt khi ply ≥ 2 (`SET NX`).
  - Mỗi tick gom thao tác Redis trong một pipeline: một lượt đọc cả hai loại khoá cho mọi người chơi, một lượt ghi các thay đổi.
  - `forfeit` gọi lại `realtime.Online` cho người sắp bị xử thua, ngay trước `Begin`. Nếu họ đã online lại thì xoá mốc và bỏ qua.
  - `markOnline` và `markOffline` cùng trả lỗi về `Tick` (gom bằng `errors.Join`), không chỗ ghi log chỗ trả lỗi.
  - `announceEnd` xoá cả 4 khoá presence/offline của ván, nên ván kết thúc ở đâu cũng không sót khoá.
  - `(*Service).replayMoves(ctx, q *store.Queries, gameID pgtype.UUID) (*chessrules.Board, []store.GameMove, error)` thay cho 4 khối replay lặp.
  - Sweeper:
    - backoff theo từng ván, giữ trong bộ nhớ: `map[uuid.UUID]backoff{next time.Time, n int}`, chờ `min(2^n giây, 60 giây)` sau mỗi lần lỗi;
    - `ListExpiredGameIDs` nhận thêm `@exclude uuid[]` để ván đang backoff không chiếm chỗ trong batch;
    - thành công thì xoá khỏi map.

- [ ] **Step 1: Viết test hỏng:**
  - `TestLeaderSingleHolder`: hai `Lock` cùng key, đúng một `Acquire` trả true; gọi lại thì người giữ vẫn true, người kia vẫn false.
  - `TestLeaderTakeoverAfterTTL`: TTL 300 ms, người giữ ngừng gọi. Người kia giành được khoá trong vòng 1 giây. `Release` của người cũ không xoá khoá của người mới.
  - `TestPresenceEventsBeforePly2`: ở ply 0, trắng ngắt kết nối. Kênh `game:` nhận `OpponentPresence{online:false, color:WHITE}`. Tiến đồng hồ 120 giây và gọi `Tick`: ván **không** bị xử thua (chỉ hết hạn đi nước đầu mới huỷ được ván). Trắng kết nối lại thì nhận `online:true`.
  - `TestAbandonTimerStartsAtPly2`: trắng offline từ ply 0, ván lên ply 2 ở thời điểm T. Ván bị xử thua khi `now ≥ T + 60s`, không phải sớm hơn.
  - `TestForfeitRechecksOnline`: đặt mốc offline đã quá hạn, rồi cho người chơi online (hub thật) trước `Tick`. Kỳ vọng ván vẫn `active` và mốc bị xoá.
  - `TestOfflineKeysClearedOnResign`: ván có mốc offline, kết thúc bằng `Resign`, không còn khoá `game:offline:*` hay `game:presence:*` của ván.
  - `TestAbandonNonLeaderSkips`: một watcher khác đang giữ khoá. `Tick` của watcher này không đổi trạng thái gì.
  - `TestSweeperPoisonedGameBackoff`: một ván làm `sweepOne` lỗi (ví dụ dòng `game_moves` hỏng). Mười ván hết hạn khác vẫn được kết thúc trong cùng tick, và ván hỏng không được thử lại trước 2 giây.
- [ ] **Step 2:** Chạy `go test ./internal/platform/leader/ ./internal/game/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.** Trong `app.New`, tạo `leader.New(o.Redis, "leader:abandon", 3*time.Second)` cho abandon watcher.
- [ ] **Step 4:** Chạy `go test ./internal/... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `fix(game): abandon watcher có leader, presence mọi ply, kiểm tra lại trước khi xử thua; sweeper backoff`.

---

### Task 4: Kết nối khách và xem ván theo từng kết nối

**Files:**
- Modify: `backend-go/internal/realtime/{topics,bus,hub,ws,tickets,service}.go`, `backend-go/internal/auth/interceptor.go` (`PublicProcedures`)
- Test: `backend-go/internal/realtime/realtime_test.go`

**Interfaces:**
- Produces:
  - `IssueTicket` thành public. Không có principal thì cấp vé khách (`userID = uuid.Nil`, `sessionID = uuid.Nil`).
  - Kết nối khách:
    - `ServeHTTP` bỏ qua `SessionActive` khi vé là vé khách;
    - chỉ có topic `system`, không vào `h.users`, không có presence, không lấy `Topics.UserTopics`.
  - `conn.id uuid.UUID` (chính là `Hello.connection_id`). Hub có thêm `byID map[uuid.UUID]*conn`, có guard của `mu`.
  - `realtime.MaxWatchedPerConn = 3`. Mỗi `conn` có `watched map[string]struct{}`.
  - `(*Bus).WatchConn(ctx, connID, userID uuid.UUID, topic string) error` và `(*Bus).UnwatchConn(ctx, connID, userID uuid.UUID, topic string) error` gửi lệnh điều khiển `watch_conn`/`unwatch_conn`, có field `conn_id`, `user_id` (rỗng cho khách) và `topic`.
  - Hub chỉ áp lệnh khi kết nối có trên instance này và `conn.userID == userID` (với khách thì cả hai là `uuid.Nil`). Đã đủ 3 ván đang xem thì bỏ qua lệnh và ghi log mức debug. Chỉ chấp nhận topic có tiền tố `game:`.
  - `leaveTopic` (khi ván kết thúc) không gỡ topic mà kết nối đang xem với tư cách khán giả. Người chơi rời ván qua `LeaveTopic`, khán giả rời qua `UnwatchConn` hoặc khi đóng kết nối.
- [ ] **Step 1: Viết test hỏng:**
  - `TestGuestTicketConnects`: `IssueTicket` không cookie thì nhận vé. Dial thì nhận `hello` và nhận sự kiện publish lên `system`, nhưng không nhận sự kiện publish lên `user:<bất kỳ>`.
  - `TestWatchAcrossInstances`: khách kết nối ở hub A, `WatchConn` gửi qua bus của hub B, publish lên `game:X`. Khách nhận được trong vòng 2 giây. Sau `UnwatchConn` thì không nhận nữa trong 500 ms.
  - `TestWatchForeignConnectionIgnored`: user U1 gửi `WatchConn` với `connID` của U2. Kết nối của U2 không nhận sự kiện `game:X`. Tương tự, user đăng nhập gửi với `connID` của khách cũng bị bỏ qua.
  - `TestWatchCap`: một kết nối xem 4 ván, chỉ 3 ván đầu được nhận sự kiện.
  - `TestWatcherKeepsTopicAfterPlayerLeave`: user U vừa chơi ván X vừa xem X trên một kết nối khác. `LeaveTopic(U, game:X)` không gỡ kết nối đang xem.
- [ ] **Step 2:** Chạy `go test ./internal/realtime/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `go test ./internal/realtime/ ./internal/auth/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(realtime): kết nối khách và lệnh xem ván theo kết nối`.

---

### Task 5: Settings mới và `internal/system` (bảo trì, banner)

**Files:**
- Create: `backend-go/internal/system/{controller,service}.go`, `backend-go/internal/system/system_test.go`, `proto/monarch/v1/system.proto`, `backend-go/cmd/api/system.go`
- Modify: `backend-go/internal/settings/settings.go`, `backend-go/db/queries/settings.sql`, `proto/monarch/v1/realtime.proto`, `backend-go/internal/apperr/apperr.go`, `backend-go/internal/server/server.go`, `backend-go/internal/app/app.go`, `backend-go/internal/auth/interceptor.go`, `backend-go/cmd/api/main.go`
- Test: `backend-go/internal/settings/settings_test.go`

**Interfaces:**
- Produces:
  - `settings.Snapshot` có thêm:
    - `MMInitialRange`, `MMRangeStep int`;
    - `MMRangeStepEvery`, `MMAnyAfter`, `MMRematchCooldown time.Duration`;
    - `EloDailyGamesPerOpponent int`;
    - `Maintenance bool`, `MaintenanceMessage string`, `Banner string`.
  - Key settings mới:
    - `mm_initial_range` (≥ 0), `mm_range_step` (≥ 0), `mm_range_step_seconds` (≥ 1), `mm_any_after_seconds` (≥ 1), `mm_rematch_cooldown_seconds` (≥ 0), `elo_daily_games_per_opponent` (≥ 1);
    - `maintenance` = `{"enabled": bool, "message": string ≤ 500}`;
    - `announcement_banner` = string ≤ 500.
  - Query `UpsertSetting(key, value jsonb, updated_by uuid NULL, now)`.
  - `(*settings.Store).Set(ctx, key string, value json.RawMessage, by uuid.UUID) error`: kiểm tra bằng parser của key, ghi, rồi `Invalidate`. Key lạ hoặc giá trị sai thì trả lỗi.
  - `system.NewController(store *settings.Store, bus *realtime.Bus, now func() time.Time) *system.Controller`:
    - `SetMaintenance(ctx, enabled bool, message string, by uuid.UUID) error`;
    - `SetBanner(ctx, banner string, by uuid.UUID) error`;
    - cả hai, sau khi ghi, publish `Announcement{message: MaintenanceMessage, maintenance, banner}` lên `system`.
  - `realtime.proto`: `Announcement` có thêm `string banner = 3`. `MatchFound` có thêm `Color color = 2`. `QueueStatus` có thêm `TimeControl time_control = 4; bool rated = 5;`.
  - `system.proto`: `service SystemService { rpc GetSystemStatus(GetSystemStatusRequest) returns (GetSystemStatusResponse); }`, với response gồm `bool maintenance = 1; string maintenance_message = 2; string banner = 3;`. Đây là RPC public.
  - `apperr.MsgMaintenance = "Hệ thống đang bảo trì, tạm thời chưa thể bắt đầu ván mới."`.
  - `game.Service.CreateRoom` và `JoinRoom` trả `FailedPrecondition` (`MsgMaintenance`) khi `snap.Maintenance`.
  - CLI:
    - `api system maintenance on --message "…"`, `api system maintenance off`, `api system banner --message "…"` (message rỗng là xoá banner);
    - chạy với DB và Redis lấy từ config như lệnh `admin`;
    - mỗi lệnh in trạng thái mới.
- [ ] **Step 1: Viết test hỏng:**
  - `TestSettingsNewKeysDefaultsAndParse`: mặc định khớp các giá trị ở Global Constraints. Banner dài 501 ký tự thì giữ mặc định.
  - `TestStoreSetRejectsInvalid`: `Set("maintenance", {"enabled":"x"})` trả lỗi và không ghi DB.
  - `TestSetMaintenancePublishesAnnouncement`: một client WebSocket nhận `Announcement{maintenance:true, message:"Bảo trì 10 phút"}`. Sau đó `GetSystemStatus` (không đăng nhập) trả cùng nội dung.
  - `TestCreateRoomBlockedInMaintenance` và `TestJoinRoomBlockedInMaintenance`: nhận `FailedPrecondition` kèm `MsgMaintenance`. Một ván đang chơi vẫn `MakeMove` được.
- [ ] **Step 2:** Chạy `go test ./internal/settings/ ./internal/system/ ./internal/game/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối vào `app.New` (field `App.System *system.Controller`) và vào `server.Deps`.
- [ ] **Step 4:** Chạy `cd backend-go && go test ./... -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(system): chế độ bảo trì, banner, SystemService và lệnh CLI`.

---

### Task 6: Chống farm Elo theo cặp và XP hòa thỏa thuận sớm

**Files:**
- Modify: `backend-go/internal/game/finish.go`, `backend-go/db/queries/ratings.sql`, `backend-go/internal/progression/rules.go`
- Test: `backend-go/internal/game/finish_test.go` (tạo mới nếu chưa có), `backend-go/internal/progression/rules_test.go`

**Interfaces:**
- Consumes: `points.DayStartVN(now) time.Time`, `Snapshot.EloDailyGamesPerOpponent` (Task 5).
- Produces:
  - Query `CountPairRatedGamesSince(user_id, opponent_id, category, since) int64`: đếm `rating_changes rc JOIN games g ON g.id = rc.game_id` với `rc.user_id = @user_id`, `rc.category = @category`, `rc.created_at >= @since` và `(g.white_id = @opponent_id OR g.black_id = @opponent_id)`.
  - `applyElo` đếm trước khi khoá dòng ratings (vẫn trong cùng transaction). Khi `count ≥ EloDailyGamesPerOpponent` thì trả `(0, 0, nil)` và không đụng `ratings` hay `rating_changes`.
  - `progression.XPForGame`: `termination == "agreement" && ply < RewardMinPly` thì trả 0.
- [ ] **Step 1: Viết test hỏng:**
  - `TestEloPairCap`: hai người chơi 4 ván blitz rated (phòng riêng) trong cùng một ngày giờ VN. Ván 1–3 có `rating_changes` và delta khác 0. Ván 4 có `GameEnded` với hai delta bằng 0, không có dòng `rating_changes`, `ratings.games` = 3. Tiến đồng hồ qua 00:00 giờ VN thì ván 5 lại tính Elo.
  - `TestEloPairCapPerCategory`: 3 ván blitz không chặn ván bullet đầu tiên.
  - `TestXPAgreementBeforePly20` trong bảng của `rules_test.go`: `agreement` ở ply 10 cho 0 XP, `agreement` ở ply 20 cho `XPDraw`, `checkmate` ở ply 7 vẫn cho `XPWin`.
- [ ] **Step 2:** Chạy `go test ./internal/game/ ./internal/progression/ -run 'EloPair|XPAgreement' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `go test ./internal/... -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): giới hạn ván tính Elo theo cặp mỗi ngày; hòa thỏa thuận sớm không có XP`.

---

### Task 7: Hàng đợi ghép trận và `MatchmakingService`

**Files:**
- Create: `backend-go/internal/matchmaking/{queue,service}.go`, `backend-go/internal/matchmaking/{queue_test,service_test}.go`
- Modify: `proto/monarch/v1/{common,account,matchmaking}.proto`, `backend-go/internal/account/service.go`, `backend-go/internal/game/{service,room}.go`, `backend-go/internal/app/app.go`, `backend-go/internal/server/server.go`, `backend-go/internal/testenv/player.go`, `backend-go/internal/apperr/apperr.go`

**Interfaces:**
- Produces:
  - `common.proto`: `message QueueState { TimeControl time_control = 1; bool rated = 2; google.protobuf.Timestamp joined_at = 3; }`. `account.proto`: `Me.queue = 12` (`QueueState`, rỗng khi không ở hàng đợi).
  - `matchmaking.proto`: `JoinQueueRequest.time_control` có `(buf.validate.field).required = true`.
  - Khoá Redis:
    - `mm:q:{initial}+{inc}:{r|c}`: ZSET, member là user id, score là Elo;
    - `mm:u:{id}`: HASH `{pool, rating, joined_ms}`;
    - `mm:pools`: SET chứa các pool đang có người.
  - `matchmaking.Pool{TC settings.TimeControl; Rated bool}` với `Key() string` và `ParsePool(string) (Pool, bool)`.
  - `matchmaking.Entry{UserID uuid.UUID; Rating int; JoinedAt time.Time}`.
  - `matchmaking.NewQueue(rdb *redis.Client) *Queue` với các method (mỗi method là một script Lua nguyên tử):
    - `Join(ctx, userID, pool Pool, rating int, now time.Time) (Entry, error)`: chuyển khỏi pool cũ nếu khác; cùng pool thì giữ `joined_ms`;
    - `Leave(ctx, userID) (bool, error)`;
    - `Get(ctx, userID) (Pool, Entry, bool, error)`;
    - `List(ctx, pool) ([]Entry, error)`;
    - `Size(ctx, pool) (int, error)`;
    - `Pools(ctx) ([]Pool, error)`;
    - `Claim(ctx, pool, a, b uuid.UUID) (bool, error)`: chỉ khi cả hai còn ở đúng pool thì xoá cả hai (ZREM + DEL hash) và trả true;
    - `Requeue(ctx, pool, e Entry) error`: thêm lại với `JoinedAt` cũ;
    - `Clear(ctx) ([]uuid.UUID, error)`: xoá mọi pool, trả danh sách người bị xoá.
  - `matchmaking.NewService(Deps{Pool, Queries, Queue, Bus, Settings, Now, Log}) *Service` cài đặt `MatchmakingServiceHandler`:
    - `JoinQueue` kiểm tra theo thứ tự:
      1. bảo trì → `FailedPrecondition` (`MsgMaintenance`);
      2. thể thức không giới hạn hoặc không có trong `snap.TimeControls` → `InvalidArgument` (`MsgBadTimeControl`);
      3. rated khi chưa xác minh email → `PermissionDenied` (`MsgVerifyForRated`);
      4. `current_game_id` khác null → `FailedPrecondition` (`MsgHasActiveGame`).

      Elo lấy từ `ratings` của thể thức đó (mặc định 1200). Thành công thì publish `QueueStatus{in_queue:true, waited_seconds:0, players_in_pool, time_control, rated}` lên `user:{id}`.
    - `LeaveQueue` idempotent. Có người rời thật thì publish `QueueStatus{in_queue:false}`.
    - `GetQueueStatus` điền đủ các field của response.
  - `game.Deps.Queue game.QueueLeaver` (interface `Leave(ctx, uuid.UUID) (bool, error)`, nil thì bỏ qua). `CreateRoom` và `JoinRoom` gọi `Leave` cho người gọi sau khi commit.
  - `account.Service` nhận một `QueueReader` (interface `Get`) để điền `Me.queue`.
  - `testenv.Player.Matchmaking monarchv1connect.MatchmakingServiceClient`.
- [ ] **Step 1: Viết test hỏng:**
  - `TestJoinQueueTwiceSingleEntry`: gọi `JoinQueue` blitz 3+0 casual hai lần song song, rồi một lần 5+0. Chỉ còn một entry, ở pool `300+0:c`. Gọi lại 5+0 thì `joined_at` không đổi.
  - `TestJoinQueueValidation`: lần lượt bảo trì, thể thức `0+0`, thể thức `7+7`, rated chưa xác minh, đang có ván. Mỗi ca ra đúng mã lỗi và thông điệp ở trên.
  - `TestClaimIsAtomic`: hai goroutine `Claim` cùng một cặp, đúng một bên true. `Claim` sau khi một người đã `Leave` trả false.
  - `TestQueueStatusEvents`: `JoinQueue` thì WebSocket nhận `QueueStatus{in_queue:true}`, `LeaveQueue` thì nhận `in_queue:false`.
  - `TestGetMeShowsQueue`: sau `JoinQueue`, `GetMe().Me.Queue` có thể thức và `joined_at`.
  - `TestCreateRoomLeavesQueue`: đang ở hàng đợi mà `CreateRoom` thành công thì `GetQueueStatus().InQueue == false`.
- [ ] **Step 2:** Chạy `go test ./internal/matchmaking/ ./internal/account/ ./internal/game/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`, nối vào `app.New` (`App.Queue *matchmaking.Queue`).
- [ ] **Step 4:** Chạy `go test ./internal/... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(matchmaking): hàng đợi Redis và MatchmakingService`.

---

### Task 8: Worker ghép trận và `game.StartMatch`

**Files:**
- Create: `backend-go/internal/matchmaking/{pair,worker}.go`, `backend-go/internal/matchmaking/{pair_test,worker_test}.go`, `backend-go/internal/game/match.go`, `backend-go/internal/game/match_test.go`
- Modify: `backend-go/db/queries/games.sql`, `backend-go/internal/app/app.go`, `backend-go/internal/testenv/api.go`

**Interfaces:**
- Consumes: `Queue` (Task 7), `leader.Lock` (Task 3), `realtime.OnlineMany`, `Snapshot.MM*` (Task 5).
- Produces:
  - `matchmaking.Params{InitialRange, Step int; StepEvery, AnyAfter time.Duration}` và `ParamsFrom(settings.Snapshot) Params`.
  - `matchmaking.Window(waited time.Duration, p Params) (rng int, unlimited bool)`.
  - `matchmaking.Pair(entries []Entry, now time.Time, p Params, blocked func(a, b uuid.UUID) bool) [][2]Entry`:
    - xét người chờ lâu nhất trước;
    - với mỗi người chưa ghép `x`, chọn `y` chưa ghép, khác `x`, không `blocked`, thoả `|Rx − Ry| ≤ Window(waited(x))`, ưu tiên `|ΔR|` nhỏ nhất rồi đến người chờ lâu hơn;
    - kết quả tất định với cùng input.
  - `matchmaking.ChooseWhite(balanceA, balanceB int, coin func() bool) bool`: true nghĩa là A cầm trắng.
  - Query `InsertMatchedGame`: `status='active'`, `source='queue'`, `code=NULL`, `creator_id=white`, có `started_at`, `turn_started_at`, `deadline_at = now + FirstMoveTimeout`, và loadout của cả hai bên. Board lấy theo bên trắng (quyết định 12.14).
  - Query `RecentColorBalance(user_id) int`: `sum(+1 trắng, −1 đen)` trên 10 ván gần nhất có `started_at IS NOT NULL`, sắp theo `started_at DESC`.
  - `game.MatchRequest{A, B uuid.UUID; TC settings.TimeControl; Rated bool}`.
  - `game.ErrUnavailable` là kiểu lỗi `struct{ Users []uuid.UUID }`, liệt kê người không còn hợp lệ (đang có ván, bị khoá, chưa xác minh khi rated).
  - `(*game.Service).StartMatch(ctx, r MatchRequest, snap settings.Snapshot) (*monarchv1.Game, error)`:
    - khoá `users` tăng dần (`LockUserRow`), kiểm tra, chọn màu bằng `RecentColorBalance` và `ChooseWhite`;
    - insert ván, đặt `current_game_id` cho cả hai, commit;
    - sau commit: `JoinTopic` cho cả hai, publish `GameStarted` lên 2 topic `user:` và topic `game:`, rồi publish `MatchFound{game_id, color}` lên topic `user:` của từng người.
  - `matchmaking.NewWorker(Deps{Queue, Game *game.Service, Bus, Settings, Redis, Lock *leader.Lock, Now, Log}, interval time.Duration) *Worker`, chu kỳ mặc định 500 ms, có `Name()` và `Run`.
  - `(*Worker).Tick(ctx) error`:
    1. không giữ khoá leader thì trả về;
    2. đọc snapshot. Đang bảo trì thì `Clear`, gửi `QueueStatus{in_queue:false}` cho từng người rồi trả về;
    3. với mỗi pool: `List`, `OnlineMany`. Loại người offline đã chờ ≥ 10 giây (`Leave` + `QueueStatus{false}`). Chạy `Pair` với `blocked` là khoá `mm:pair:{lo}:{hi}` còn tồn tại (đọc bằng một lượt MGET);
    4. với mỗi cặp: `Claim`, rồi `StartMatch`. Thành công thì `SET mm:pair:{lo}:{hi} PX cooldown`. Gặp `ErrUnavailable` thì `Requeue` người còn hợp lệ với `JoinedAt` cũ và gửi `QueueStatus{false}` cho người bị loại. Lỗi khác thì `Requeue` cả hai và ghi log;
    5. người còn chờ thì nhận `QueueStatus` khi `floor(waited/5s)` đổi so với tick trước (lưu trong bộ nhớ của leader).
  - `app.New` đăng ký worker với `leader.New(o.Redis, "leader:matchmaking", 2*time.Second)`, field `App.Matchmaker *matchmaking.Worker`.
  - `testenv.WithSecondInstance()` hoặc helper `testenv.StartAPIs(t, env, 2)` cho test hai instance dùng chung DB và Redis.
- [ ] **Step 1: Viết test hỏng:**
  - `TestWindow` và `TestPair` (bảng, thuần):
    - chờ 0 giây cho khoảng ±100, chờ 5 giây cho ±150, chờ 29 giây cho ±350, chờ 30 giây là không giới hạn;
    - 1200 và 1290 ghép ngay, 1200 và 1350 chỉ ghép sau 10 giây;
    - cặp bị `blocked` không bao giờ ghép, kể cả sau 30 giây;
    - ba người 1200, 1210, 1500 cùng chờ 0 giây thì ghép 1200–1210;
    - người chờ lâu được xét trước.
  - `TestChooseWhite`: (2, −1) cho B cầm trắng; (−3, 0) cho A cầm trắng; (1, 1) theo `coin`.
  - `TestWorkerMatchesPair`: hai người verified cùng `JoinQueue` blitz 3+0 rated và cùng online. Gọi `Tick`. Cả hai nhận `MatchFound`, màu khác nhau. `GetGame` cho ván `active` với `rated=true`, `code` rỗng. Hàng đợi rỗng. `GetMe().ActiveGameId` khớp.
  - `TestRematchCooldown`: ghép, một người đầu hàng, cả hai vào lại hàng. Trong 2 phút (đồng hồ giả) không được ghép lại với nhau, kể cả khi đã chờ hơn 30 giây; sau 2 phút thì ghép.
  - `TestMatchSkipsUserWithActiveGame`: A vào hàng, rồi A tạo phòng riêng qua đường vòng (bỏ qua `Leave` bằng cách ghi trực tiếp entry Redis), B vào hàng. `Tick` thì không tạo ván, B vẫn trong hàng với `joined_at` cũ, A bị loại và nhận `QueueStatus{false}`.
  - `TestOfflineQueuedUserDropped`: A vào hàng và không có WebSocket, B online. Ở 9 giây, A vẫn trong hàng; ở 10 giây, A bị loại, không có ván nào.
  - `TestTwoWorkersNoDoubleMatch`: hai worker trên hai instance, mỗi worker một `leader.Lock`, chạy `Tick` song song 20 lần với 6 người trong pool. Mỗi người có đúng một ván `active`, tổng cộng 3 ván.
  - `TestColorBalance`: A vừa cầm trắng 3 ván, B cầm đen 3 ván. Ván ghép tiếp theo A cầm đen.
  - `TestQueueStatusPeriodic`: chờ 0 → 12 giây với các tick mỗi 500 ms, nhận đúng 2 sự kiện định kỳ (ở mốc 5 và 10 giây) với `waited_seconds` tương ứng.
- [ ] **Step 2:** Chạy `go test ./internal/matchmaking/ ./internal/game/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `go test ./internal/... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(matchmaking): worker ghép trận theo Elo có nới khoảng, cooldown, cân bằng màu`.

---

### Task 9: Bảo trì với hàng đợi (kiểm tra xuyên tính năng)

Task nhỏ: khép vòng hành vi bảo trì sau khi đã có hàng đợi.

**Files:**
- Test: `backend-go/internal/matchmaking/maintenance_test.go`
- Modify: chỉ sửa code nếu test lộ lỗi.

- [ ] **Step 1: Viết test** `TestMaintenanceClearsQueueKeepsGames`:
  - A, B đang chơi một ván; C, D đang chờ ở hai pool khác nhau.
  - `System.SetMaintenance(true, "Bảo trì")`. Mọi client nhận `Announcement{maintenance:true}`. `Tick` của worker thì C và D nhận `QueueStatus{false}`, hàng đợi rỗng.
  - `JoinQueue` của C, `CreateRoom` của D đều trả `MsgMaintenance`.
  - A đi nước thành công, rồi B đầu hàng: ván kết thúc và có `GameEnded`.
  - Tắt bảo trì: C vào hàng lại được.
- [ ] **Step 2:** Chạy `go test ./internal/matchmaking/ -run Maintenance -count=1`. Kỳ vọng PASS. Nếu FAIL thì sửa code ở task này.
- [ ] **Step 3: Commit** `test(matchmaking): bảo trì xoá hàng đợi, ván đang chơi vẫn tiếp tục`.

---

### Task 10: Bảng xếp hạng Elo và rank theo mùa

**Files:**
- Create: `backend-go/internal/leaderboard/service.go`, `backend-go/internal/leaderboard/service_test.go`, `backend-go/db/queries/leaderboard.sql`
- Modify: `proto/monarch/v1/leaderboard.proto`, `backend-go/internal/auth/interceptor.go`, `backend-go/internal/server/server.go`, `backend-go/internal/app/app.go`, `backend-go/internal/testenv/player.go`

**Interfaces:**
- Produces:
  - `leaderboard.proto`:
    - `enum LeaderboardKind { LEADERBOARD_KIND_UNSPECIFIED = 0; LEADERBOARD_KIND_ELO = 1; LEADERBOARD_KIND_SEASON_RANK = 2; }`. UNSPECIFIED được xử lý như ELO;
    - `GetLeaderboardRequest.kind = 3`. `category` có `enum = {defined_only: true, not_in: [0]}`;
    - `LeaderboardEntry` có thêm `RankTier tier = 5; uint32 division = 6; int32 rank_points = 7;` (chỉ dùng cho bảng mùa; khi đó `rating` bằng 0);
    - `GetLeaderboardResponse.season_id = 3`.
  - Query:
    - `ListEloLeaderboard(category, active_since, now, min_games, limit)`: join `users`, bỏ người có `banned_until > now`;
    - `ListSeasonLeaderboard(season_id, category, now, limit)`.
  - `leaderboard.NewService(Deps{Queries, Redis, Now, Log, TTL time.Duration}) *Service`, TTL mặc định 60 giây:
    - cache key `lb:elo:{category}` và `lb:season:{season_id}:{category}`, giá trị là bytes proto của danh sách đầy đủ (tối đa 100 entry);
    - phân trang sau khi đọc cache, `page_size` mặc định 50;
    - `rank` = vị trí (bắt đầu từ 1);
    - Redis lỗi thì đọc DB trực tiếp.
  - `GetLeaderboard` là RPC public.
  - `testenv.Player.Leaderboard` và `testenv.API.Guest()` trả các client không có cookie (`Game`, `Leaderboard`, `Realtime`, `System`).
- [ ] **Step 1: Viết test hỏng:**
  - `TestEloLeaderboardFilters`: 4 user blitz:
    - (1500, 12 ván, chơi hôm qua): có mặt;
    - (1600, 9 ván): không có;
    - (1550, 15 ván, `updated_at` 31 ngày trước): không có;
    - (1700, 20 ván, đang bị khoá): không có.

    Khách (không cookie) gọi được.
  - `TestEloLeaderboardOrderAndRank`: Elo bằng nhau thì người nhiều ván xếp trước. `rank` là 1, 2, 3.
  - `TestLeaderboardCache`: đọc lần đầu, sửa Elo trong DB, đọc lại trong 60 giây thì thấy giá trị cũ, quá 60 giây thì thấy giá trị mới. Dùng `Deps.TTL` ngắn (300 ms) để test chạy nhanh.
  - `TestSeasonLeaderboard`: `kind=SEASON_RANK` trả `season_id` của mùa active, mỗi entry có `tier`/`division`/`rank_points` đúng `TierOf`.
  - `TestLeaderboardPaging`: 100 entry, `page=2, page_size=50` trả rank 51–100, `total = 100`.
- [ ] **Step 2:** Chạy `go test ./internal/leaderboard/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen`.
- [ ] **Step 4:** Chạy `go test ./internal/... -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(leaderboard): bảng xếp hạng Elo và rank theo mùa có cache`.

---

### Task 11: Xem ván live: `ListLiveGames`, `WatchGame`, `GetGame` công khai

**Files:**
- Create: `backend-go/internal/game/spectate.go`, `backend-go/internal/game/spectate_test.go`
- Modify: `backend-go/internal/game/service.go`, `backend-go/db/queries/games.sql`, `backend-go/internal/auth/interceptor.go`

**Interfaces:**
- Consumes: `Bus.WatchConn`/`UnwatchConn` (Task 4), `games.source` (Task 1).
- Produces:
  - `PublicProcedures` có thêm `GetGame`, `ListLiveGames`, `WatchGame`, `UnwatchGame`, `GetLeaderboard`, `GetSystemStatus`, `IssueTicket`.
  - `GetGame`: không đăng nhập vẫn gọi được. Ván `waiting` mà người xem không phải người chơi thì trả `NotFound` (`MsgGameNotFound`).
  - Query `ListLiveGames(limit, offset)` và `CountLiveGames()`: `status='active' AND source='queue'`, sắp theo `started_at DESC, id`.
  - `ListLiveGames` trả danh sách không kèm nước đi, có `PageInfo`. Người chơi được tải bằng một query mới `ListUsersByIDs(ids uuid[])` thêm vào `db/queries/users.sql` (bỏ kiểu N+1).
  - `WatchGame(game_id, connection_id)`:
    - `connection_id` phải là uuid, nếu không thì `InvalidArgument` (`MsgInvalidInput`);
    - ván không tồn tại hoặc đang `waiting` thì `NotFound`; ván không còn `active` thì `FailedPrecondition` (`MsgGameNotActive`);
    - hợp lệ thì gọi `Bus.WatchConn(connID, callerOrNil, GameTopic(id))`.
  - `UnwatchGame` luôn thành công, kể cả khi ván đã kết thúc.
  - Thêm rule `string.uuid = true` cho `connection_id` của `WatchGameRequest`/`UnwatchGameRequest` (proto), chạy `make gen`.
- [ ] **Step 1: Viết test hỏng:**
  - `TestGuestWatchesLiveGame`: ván ghép trận giữa A và B. Khách lấy vé, dial, đọc `connection_id` từ `hello`. Khách thấy ván trong `ListLiveGames`, gọi `WatchGame`. Sau đó A đi nước thì khách nhận `MoveMade`, B đầu hàng thì khách nhận `GameEnded`. `GetGame` của khách trả đủ nước đi và `code` rỗng.
  - `TestPrivateRoomNotListedButWatchable`: ván phòng riêng không có trong `ListLiveGames`, nhưng `WatchGame` theo id vẫn thành công và khách nhận `MoveMade`.
  - `TestWaitingRoomHiddenFromOthers`: phòng đang chờ. `GetGame` của khách và của người khác đều trả `NotFound`; chủ phòng thấy `code`.
  - `TestWatchFinishedGame`: `WatchGame` trên ván đã kết thúc trả `FailedPrecondition`.
  - `TestUnwatchStopsEvents`: sau `UnwatchGame`, khách không nhận `MoveMade` trong 500 ms.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run 'Watch|Live|Waiting' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `go test ./internal/... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): khách xem ván live, ListLiveGames, WatchGame/UnwatchGame`.

---

### Task 12: `ReportService.ReportPlayer`

**Files:**
- Create: `backend-go/internal/report/service.go`, `backend-go/internal/report/service_test.go`, `backend-go/db/queries/reports.sql`
- Modify: `backend-go/db/migrations/00006_matchmaking_community.sql`, `backend-go/internal/apperr/apperr.go`, `backend-go/internal/server/server.go`, `backend-go/internal/app/app.go`, `backend-go/internal/testenv/player.go`

**Interfaces:**
- Produces:
  - Bảng `reports`:
    - `id uuid PK`, `reporter_id uuid NOT NULL REFERENCES users(id)`, `target_id uuid NOT NULL REFERENCES users(id)`, `game_id uuid REFERENCES games(id)`;
    - `reason text NOT NULL CHECK (reason IN ('cheating','abuse','stalling','other'))`;
    - `details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000)`;
    - `status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed'))`;
    - `created_at timestamptz NOT NULL`, `handled_at timestamptz`, `handled_by uuid REFERENCES users(id)`;
    - `CHECK (reporter_id <> target_id)`.

    Index:
    - `CREATE UNIQUE INDEX reports_open_once ON reports(reporter_id, target_id, COALESCE(game_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'open'`;
    - `CREATE INDEX reports_status_created_idx ON reports(status, created_at DESC)`.
  - `report.NewService(Deps{Queries, Now, Log}) *Service`. `ReportPlayer`:
    - cần đăng nhập;
    - tự báo cáo mình thì `InvalidArgument` (`MsgCannotReportSelf = "Bạn không thể báo cáo chính mình."`);
    - người bị báo cáo không tồn tại thì `NotFound` (`MsgPlayerNotFound`);
    - có `game_id` mà ván không tồn tại thì `NotFound` (`MsgGameNotFound`); người bị báo cáo không phải người chơi của ván thì `InvalidArgument` (`MsgNotInGame = "Người này không chơi trong ván đó."`);
    - trùng báo cáo đang mở thì `AlreadyExists` (`MsgAlreadyReported = "Bạn đã báo cáo người này, quản trị viên đang xem xét."`);
    - thành công thì trả `report_id`.
- [ ] **Step 1: Viết test hỏng:** `TestReportPlayer` gồm một ca thành công (có và không có `game_id`) và đủ 5 ca lỗi ở trên, mỗi ca đúng mã lỗi và thông điệp. Thêm `TestReportRateLimit`: bật `WithRateLimit()`, lần báo cáo thứ 11 trong một giờ trả `ResourceExhausted`.
- [ ] **Step 2:** Chạy `go test ./internal/report/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt**, chạy `make gen` (sqlc).
- [ ] **Step 4:** Chạy `go test ./... -count=1`. Kỳ vọng PASS (kể cả `TestMigrationsUpDownUp`).
- [ ] **Step 5: Commit** `feat(report): ReportService.ReportPlayer và bảng reports`.

---

### Task 13: Smoke, tài liệu và chốt giai đoạn

**Files:**
- Modify: `backend-go/internal/smoke/smoke_test.go`, `docs/superpowers/plans/2026-11-26-monarch-go-platform-roadmap.md`, `docs/superpowers/plans/2026-11-27-phase-2-followups.md`
- Create: `docs/superpowers/plans/2026-11-27-phase-3-followups.md`

- [ ] **Step 1:** Thêm `TestSmokeMatchmakingSpectate` vào smoke:
  - hai tài khoản verified `JoinQueue` blitz 3+0 casual, cả hai nhận `MatchFound` trong 5 giây;
  - một khách lấy vé, thấy ván trong `ListLiveGames`, gọi `WatchGame`;
  - người cầm trắng đi `e2e4`, khách nhận `MoveMade`; người cầm đen đầu hàng, khách nhận `GameEnded`;
  - `GetLeaderboard` (khách) trả không lỗi; `GetSystemStatus` trả `maintenance=false`;
  - `ReportPlayer` thành công.
- [ ] **Step 2:** Cập nhật tài liệu:
  - roadmap: đánh dấu giai đoạn 3 "(đã xong)" sau khi qua review;
  - dòng đầu của "Nguyên tắc xuyên suốt" đã được sửa ở bước bàn giao (chủ dự án tự merge `main` và push `origin`, cấm push `openai`); chỉ cần kiểm tra lại;
  - followups giai đoạn 2: gạch các mục đã xử lý;
  - followups giai đoạn 3: ghi việc tồn đọng từ các lượt review.
- [ ] **Step 3:** Chạy `make gen && git diff --exit-code`, `make test`, rồi `make dev` + `make seed` + `make smoke`. Kỳ vọng tất cả PASS.
- [ ] **Step 4:** Review cả branch bằng Opus. Sửa mọi lỗi được xác nhận, rồi chạy lại Step 3.
- [ ] **Step 5: Commit** `test(smoke): ghép trận và xem ván live; docs: chốt giai đoạn 3`. Sau đó hỏi chủ dự án trước khi merge vào `develop`.
