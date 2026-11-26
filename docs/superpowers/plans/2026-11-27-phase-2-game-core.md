# Giai đoạn 2: Lõi ván đấu. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hai người chơi thật chơi được trọn một ván online qua Connect:
- tạo phòng riêng bằng mã, vào phòng, đi nước có đồng hồ do server tính;
- ván kết thúc do chiếu hết, hòa tự động, hết giờ, đầu hàng, thỏa thuận hòa, huỷ ván hoặc mất kết nối;
- Elo và điểm thưởng được cập nhật trong cùng transaction;
- mua vật phẩm, chọn bộ quân và mặt bàn;
- mọi sự kiện ván được đẩy qua WebSocket.

**Architecture:**
- Ghép nối production và test được gom về một hàm dựng chung `internal/app`, để mỗi service mới chỉ cần nối vào một chỗ.
- Có 3 package logic thuần, test bằng bảng mà không cần DB: `internal/chessrules` (bọc thư viện luật cờ), `internal/clock` và `internal/rating`.
- `internal/game` giữ nguồn sự thật trong bảng `games`. Mọi thay đổi trạng thái ván chạy trong transaction có `SELECT … FOR UPDATE`, và chỉ publish lên Redis sau khi commit.
- Có 2 worker nền, đều idempotent nên chạy song song trên nhiều instance được:
  - quét hạn chót bằng `FOR UPDATE SKIP LOCKED`;
  - theo dõi presence để xử thua khi mất kết nối, dùng `SET NX` trên Redis để chỉ một instance phát sự kiện.
- Kinh tế: sổ điểm append-only (`internal/points`), cửa hàng (`internal/shop`), loadout trong `internal/account`.

**Tech Stack:**
- giữ nguyên từ giai đoạn 1: Go 1.27, connect-go, pgx/v5 + sqlc, goose, go-redis v9, coder/websocket, protovalidate, testcontainers-go;
- dependency mới duy nhất: `github.com/corentings/chess/v2` **v2.6.1**, dùng cho luật cờ.

**Spec:**
- `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`:
  - các mục 8.4 (topic `game:`, presence), 8.5, 8.7 (không gồm bảng xếp hạng), 8.8, 8.10 (phần ván đấu và kinh tế);
  - các quyết định ở mục 12: số 6, 9, 10, 11, 12 và 14.
- Lộ trình: `docs/superpowers/plans/2026-11-26-monarch-go-platform-roadmap.md`.
- Việc tồn đọng được gộp vào giai đoạn này: `docs/superpowers/plans/2026-11-26-phase-1-followups.md`, mục "Phải làm trước hoặc ngay đầu giai đoạn 3":
  - presence;
  - TTL cho khoá seq;
  - kiểm tra phiên khi đổi vé WebSocket;
  - gom phần ghép nối production và test.

## Global Constraints

### Repo và quy trình
- Code nằm ở checkout gốc, trên branch `feature/quandh/game_core` tách từ `develop`. Không tạo worktree, không push.
- Không sửa các file sau:
  - `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`;
  - `backend-go/db/migrations/00002_asset_catalog.sql`;
  - target `seed` trong Makefile;
  - code cũ: `backend/`, `dist/`, `drizzle/`, `package.json`, `.openai/`.
- Text hiển thị cho người dùng bằng tiếng Việt, đặt trong `internal/apperr`. Code và comment bằng tiếng Anh. Không lộ lỗi nội bộ ra client.

### Chiều dữ liệu và sự kiện
- Client gửi lệnh qua Connect, WebSocket chỉ để server đẩy về.
- Server **không bao giờ nhận FEN hay trạng thái bàn cờ từ client**. `MakeMove` chỉ nhận `uci` và `expected_ply`.
- Sự kiện ván đi trên topic `game:{id}`. Sự kiện tài khoản (`PointsChanged`, `GameStarted` cho người chơi) đi trên `user:{id}`.

### Transaction và thời gian
- Chỉ publish sau khi commit. Publish lỗi thì ghi log, không rollback và không trả lỗi cho client.
- **Thứ tự khoá** để tránh deadlock: dòng `games`, rồi các dòng `users` theo id tăng dần, rồi các dòng `ratings` theo `user_id` tăng dần.
- Mọi thời điểm trong lõi ván đấu và kinh tế lấy từ đồng hồ tiêm vào (`now func() time.Time`) và truyền vào SQL thành tham số. Không dùng `now()` của SQL trong các query mới, để test điều khiển được bằng đồng hồ giả.
- Mọi thời điểm lưu bằng `timestamptz` UTC. ID dùng UUIDv7, sinh trong Go.

### Giá trị cố định
- **Thể thức mặc định** (`initial_seconds+increment_seconds`): `60+0`, `120+1`, `180+0`, `180+2`, `300+0`, `300+3`, `600+0`, `600+5`, `900+10`. Phòng riêng có thêm `0+0` (không giới hạn), luôn là ván casual.
- **Phân loại Elo:** thời lượng ước tính = `initial + 40 × increment` giây. Dưới 180 là bullet, dưới 480 là blitz, còn lại là rapid.
- **Đi nước đầu:** mỗi bên có **30 giây**. Quá hạn ở ply 0 hoặc 1 thì ván bị huỷ (`aborted`). Đồng hồ không trừ và không cộng increment cho ply 0 và 1, chỉ chạy từ ply 2.
- **Mất kết nối:** quá **60 giây** thì xử thua (`abandon`), chỉ áp dụng khi ply ≥ 2.
- **Phòng chờ** hết hạn sau **30 phút**.
- **Elo:**
  - khởi điểm 1200;
  - K = 40 khi chưa đủ 30 ván, 10 khi rating hiện tại ≥ 2400, còn lại 20;
  - delta = `round(K × (S − E))` với `E = 1/(1+10^((Rđối thủ−Rmình)/400))`.
- **Điểm thưởng:**
  - thắng được **10** điểm;
  - giới hạn **100** điểm thắng mỗi ngày, ngày tính theo `Asia/Ho_Chi_Minh` (00:00 giờ Việt Nam);
  - ván kết thúc bằng `resign` hoặc `abandon` khi ply < **20** thì không được điểm;
  - hòa và huỷ ván không được điểm.
- **Mã phòng:** 8 ký tự từ bảng `23456789ABCDEFGHJKMNPQRSTUVWXYZ`. Input được chuẩn hoá: viết hoa, bỏ khoảng trắng và dấu `-`.
- **Worker:** quét hạn chót mỗi **250 ms**; theo dõi mất kết nối mỗi **1 giây**.
- **Realtime:**
  - khoá `rt:seq:{topic}` có TTL **24 giờ**, làm mới ở mỗi lần publish;
  - presence có TTL **15 giây**, làm mới mỗi **5 giây** (giữ nguyên).

### Test và sinh code
- Test cần Docker gắn `if testing.Short() { t.Skip(...) }`.
- `make gen` phải idempotent: chạy xong thì `git diff --exit-code` sạch.
- Test cuối giai đoạn chạy bằng Docker: `make test`, và `make smoke` trên stack dev.

## Review Focus

1. **Bấm đúp hoặc client gửi lại cùng một nước:** hai `MakeMove` cùng `expected_ply` chạy song song thì đúng một nước được ghi. Request kia nhận `Aborted`, và không có `game_moves` trùng. → `TestConcurrentMoves` (Task 9)
2. **Nước đi đến cùng lúc worker quét hết giờ,** hoặc hai instance cùng quét một ván: ván chỉ kết thúc một lần, có đúng một dòng `rating_changes` cho mỗi người và đúng một `GameEnded`. → `TestSweeperConcurrentTicks` (Task 11)
3. **Người chơi mở hai tab, hoặc kết nối ở hai instance:** đóng một tab không được làm phát `OpponentPresence(offline)` hay xử thua oan. → `TestPresenceMultiInstance` (Task 2) và `TestSecondTabCloseKeepsOnline` (Task 12)
4. **Hai lệnh mua chạy song song** với tổng giá vượt số dư: đúng một lệnh thành công và số dư không bao giờ âm. → `TestBuyConcurrent` (Task 7)
5. **Hai người cùng vào một mã phòng, hoặc một người tạo hai phòng cùng lúc:** đúng một request thành công, request kia nhận lỗi có thông điệp tiếng Việt, không phải `Internal`. → `TestJoinRace` và `TestCreateRoomConcurrent` (Task 8)

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `backend-go/internal/app/app.go` | Hàm dựng chung: interceptor, service, hub, worker. Dùng cho cả `cmd/api` và `testenv` |
| `backend-go/internal/testenv/{clock,player}.go` | Đồng hồ giả. Người chơi test: client Connect và WebSocket |
| `backend-go/internal/realtime/*` | Presence theo từng instance, TTL seq, kiểm tra phiên khi đổi vé, topic động (`JoinTopic`/`LeaveTopic`) |
| `proto/monarch/v1/{common,account,game,shop,realtime}.proto` | Loadout 3 nhóm, `GameLoadout`, `draw_offer`, `server_time`, `active_game_id`, ràng buộc protovalidate |
| `backend-go/db/migrations/00004_game_core.sql` | `settings`, `games`, `game_moves`, `ratings`, `rating_changes`, `point_transactions`, `purchases`, `users.current_game_id` |
| `backend-go/db/queries/{settings,points,shop,ratings,games}.sql` | Query sqlc; mỗi task thêm file của mình |
| `backend-go/internal/chessrules/` | Bọc `corentings/chess/v2`: replay UCI, áp nước, phát hiện kết thúc, kiểm tra đủ quân chiếu hết |
| `backend-go/internal/clock/` | Tính đồng hồ thuần khi có nước đi |
| `backend-go/internal/rating/` | Phân loại thể thức, hệ số K, delta Elo |
| `backend-go/internal/settings/` | Cấu hình đọc từ bảng `settings` (có mặc định), cache ngắn |
| `backend-go/internal/points/` | Ghi sổ điểm, cộng điểm thắng có giới hạn mỗi ngày |
| `backend-go/internal/shop/` | `ShopService` |
| `backend-go/internal/account/` | `SetLoadout`; `GetMe` trả loadout, ratings, `active_game_id` |
| `backend-go/internal/game/` | `GameService` (phòng, nước đi, đầu hàng, hòa, huỷ), kết thúc ván, worker quét hạn chót, worker theo dõi mất kết nối |
| `backend-go/internal/smoke/smoke_test.go` | Smoke test: một ván trọn vẹn và một lần mua hàng trên stack dev |

---

### Task 1: Hàm dựng chung `internal/app`

Gom phần ghép nối đang lặp ở `cmd/api/main.go` và `internal/testenv/api.go` về một chỗ. Lỗi đồng hồ phiên bị nil ở giai đoạn 1 đã lọt qua đúng khe này. Từ task này, mọi service mới chỉ được nối trong `app.New`.

**Files:**
- Create: `backend-go/internal/app/app.go`, `backend-go/internal/app/app_test.go`, `backend-go/internal/testenv/clock.go`
- Modify: `backend-go/cmd/api/main.go`, `backend-go/internal/testenv/api.go`

**Interfaces:**
- Consumes: mọi constructor của giai đoạn 1 (`auth.NewService`, `auth.NewSessions`, `account.NewService`, `ratelimit.*`, `realtime.NewHub`, `realtime.NewTickets`, `realtime.NewBus`, `realtime.NewService`, `validation.NewInterceptor`, `server.NewHandler`).
- Produces:
  - `app.Options`:
    - `Pool *pgxpool.Pool`, `Redis *redis.Client`, `Mailer` (cùng interface mà `auth.ServiceDeps.Mailer` đang nhận);
    - `PublicOrigins []string`, `PublicURL string`, `CookieSecure bool`, `TrustedProxies []netip.Prefix`;
    - `Now func() time.Time` (nil nghĩa là `time.Now().UTC()`), `Log *slog.Logger` (nil nghĩa là `slog.Default()`);
    - `RateLimit bool`, `PreAuthRule *ratelimit.Rule` (nil nghĩa là mặc định production);
    - `DisableWorkers bool`.
  - `app.New(o Options) (*App, error)`.
  - `App` có các field `Handler http.Handler`, `Hub *realtime.Hub`, `Bus *realtime.Bus`.
  - `(*App).Run(ctx context.Context) error`: chạy hub và mọi worker đã đăng ký (trừ khi `DisableWorkers`). Chỉ trả về khi tất cả đã dừng.
  - `app.Worker` là interface `Run(ctx context.Context) error`. Các task sau thêm worker vào danh sách nội bộ của `App` và gắn thêm field export (`Sweeper`, `Abandon`).
  - `testenv.NewClock(start time.Time) *testenv.Clock`, với các method `Now() time.Time` và `Advance(d time.Duration)`, an toàn khi gọi đồng thời.
  - `testenv.API` có thêm field `App *app.App`. `StartAPI` mặc định đặt `DisableWorkers: true`; option `testenv.WithWorkers()` bật lại. Test gọi `Tick` của worker trực tiếp để kết quả tất định.

- [ ] **Step 1: Viết test hỏng** trong `internal/app/app_test.go`:
  - `TestNewDefaultsClockAndLog`: `app.New` với `Now: nil, Log: nil` và DB/Redis của `testenv.New(t)`. Chạy `Handler` trên `httptest`, đăng ký qua `AuthService.Register`, rồi gọi `AccountService.GetMe` bằng cookie vừa nhận. Kỳ vọng thành công, không panic.
  - `TestRunStopsOnCancel`: `Run` trả về `nil` trong vòng 5 giây sau khi huỷ ctx.
- [ ] **Step 2:** Chạy `cd backend-go && go test ./internal/app/ -run 'TestNew|TestRun' -count=1`. Kỳ vọng FAIL vì package `app` chưa có.
- [ ] **Step 3: Cài đặt `app.New` và `App.Run`.** Giữ nguyên thứ tự interceptor: validate, pre-auth IP limit, auth, rate-limit; hai limiter chỉ có khi `RateLimit`. Sau đó:
  - rút gọn `cmd/api/main.go::serve` thành: đọc config, tạo pool và Redis, bootstrap admin, `app.New`, chạy `App.Run` song song với 2 HTTP server;
  - rút gọn `testenv.StartAPI` thành lời gọi `app.New` với các option test;
  - thêm `testenv/clock.go`.
- [ ] **Step 4:** Chạy `cd backend-go && go test ./... -count=1`. Kỳ vọng PASS, kể cả toàn bộ test giai đoạn 1 không sửa nội dung.
- [ ] **Step 5: Commit** `refactor(app): gom ghép nối production và test về internal/app`.

---

### Task 2: Nâng cấp realtime: presence, TTL seq, phiên khi đổi vé, topic động

**Files:**
- Modify: `backend-go/internal/realtime/{topics,bus,presence,hub,ws,users}.go`, `backend-go/internal/realtime/realtime_test.go`, `backend-go/db/queries/sessions.sql`, `backend-go/internal/app/app.go`

**Interfaces:**
- Consumes: `store.Queries` (`GetActiveSession` thêm ở task này).
- Produces:
  - `realtime.GameTopic(id uuid.UUID) string` trả `"game:" + id`.
  - `(*Bus).JoinTopic(ctx, userID uuid.UUID, topic string) error` và `(*Bus).LeaveTopic(ctx, userID uuid.UUID, topic string) error`. Đây là lệnh điều khiển kiểu mới (`join_topic`, `leave_topic`): mọi instance thêm hoặc bỏ `topic` cho tất cả kết nối của user đó.
  - `realtime.TopicLookup` là interface `UserTopics(ctx, userID uuid.UUID) ([]string, error)`, gắn vào `HubOptions.Topics`. Nil nghĩa là không có topic thêm.
  - `realtime.UserLookup` có thêm method `SessionActive(ctx, sessionID uuid.UUID) (bool, error)`. `StoreUsers` cài đặt method này bằng query `GetActiveSession`: phiên tồn tại, `revoked_at IS NULL` và `expires_at > @now`.
  - `realtime.OnlineMany(ctx, rdb *redis.Client, ids []uuid.UUID) (map[uuid.UUID]bool, error)`. `Online` giữ nguyên chữ ký.

- [ ] **Step 1: Viết test hỏng** trong `realtime_test.go`:
  - `TestPresenceMultiInstance`: user kết nối ở hub A và hub B, đóng kết nối ở A thì `Online` vẫn `true`; đóng nốt B thì `Online` là `false` ngay, không phải chờ TTL.
  - `TestPresenceExpiresWithoutRefresh`: hub có `PresenceTTL: 300ms` và `PresenceRefresh: 1h`. Dừng `Run` mà không unregister (mô phỏng instance chết). `Online` trở về `false` trong vòng 1 giây.
  - `TestOnlineMany`: 3 user, 1 đang online. Kết quả map có đúng 3 khoá, đúng 1 giá trị `true`.
  - `TestSeqKeyHasTTL`: sau `Publish` lên `game:<uuid>`, `PTTL rt:seq:game:<uuid>` nằm trong khoảng `(23h, 24h]`.
  - `TestTicketRejectedAfterSessionRevoked`: cấp vé, thu hồi phiên trong DB, rồi dial. Kỳ vọng HTTP 401.
  - `TestJoinTopicAcrossInstances`: user kết nối ở hub A, gọi `JoinTopic` qua bus của hub B, publish lên `game:X`. Client nhận được (chờ tối đa 2 giây). Sau `LeaveTopic`, publish tiếp thì client không nhận trong 500 ms.
  - `TestInitialTopicsOnConnect`: `HubOptions.Topics` trả `["game:X"]`. Sự kiện publish lên `game:X` ngay sau khi client nhận `hello` thì không bị mất.
- [ ] **Step 2:** Chạy `go test ./internal/realtime/ -count=1`. Kỳ vọng các test mới FAIL.
- [ ] **Step 3: Cài đặt.**
  - **Presence** chuyển sang sorted set `presence:{userID}`: member là id của hub, score là thời điểm hết hạn tính bằng ms theo `redis.call('TIME')`. Dùng 3 script Lua:
    - làm mới: `ZADD` cộng với `PEXPIRE` khoá;
    - `ZREM` khi đóng kết nối cuối cùng của user trên instance;
    - kiểm tra online: `ZREMRANGEBYSCORE key -inf now`, rồi `ZCARD > 0`.

    Bỏ `delIfOwner`.
  - **Script publish:** thêm `PEXPIRE KEYS[1] ARGV[2]`, với ARGV[2] là 86400000.
  - **Vé WebSocket:** `ServeHTTP` gọi `SessionActive` ngay sau `Redeem`. Nếu phiên không còn hiệu lực thì trả 401.
  - **Topic theo kết nối:** mỗi `conn` giữ tập topic riêng. `register` nhận thêm `UserTopics` (lấy trước khi register) và chờ ack cho cả các topic đó trước khi nhả `hello`. Lệnh `join_topic` và `leave_topic` subscribe hoặc unsubscribe kênh Redis khi topic mới xuất hiện hoặc không còn kết nối nào.
  - Cập nhật `fakeUsers` trong test.
- [ ] **Step 4:** Chạy `go test ./internal/realtime/ ./internal/app/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(realtime): presence theo instance, TTL seq, kiểm tra phiên khi đổi vé, topic động`.

---

### Task 3: Hợp đồng dữ liệu: proto và migration `00004_game_core`

**Files:**
- Modify: `proto/monarch/v1/{common,account,game,shop,realtime}.proto`
- Create: `backend-go/db/migrations/00004_game_core.sql`, `backend-go/db/migrations/migrations_test.go` (nếu chưa có test up/down)
- Regenerate: `backend-go/gen/**`, `frontend/packages/api/src/gen/**`

**Interfaces:**
- Produces, phần proto:
  - **`Loadout`:** thay toàn bộ field bằng `string pieces_3d = 1; string pieces_2d = 2; string board = 3;`.
  - **`message GameLoadout`:** `string white_pieces_3d = 1; string white_pieces_2d = 2; string black_pieces_3d = 3; string black_pieces_2d = 4; string board = 5;`.
  - **`Game`** thêm `GameLoadout loadout = 18; Color draw_offer = 19; RatingCategory category = 20;`. `category` là `UNSPECIFIED` với ván không giới hạn.
  - **`GetGameResponse`** thêm `google.protobuf.Timestamp server_time = 2;`.
  - **`Me`** thêm `string active_game_id = 8;`.
  - **`CatalogKind`:** `CATALOG_KIND_UNSPECIFIED = 0; CATALOG_KIND_PIECES_3D = 1; CATALOG_KIND_PIECES_2D = 2; CATALOG_KIND_BOARD = 3;`. `CatalogItem` thêm `bool is_default = 8;`.
  - **`OpponentPresence`** thêm `Color color = 3;`. `GameEnded` thêm `uint64 version = 7;`.
  - **Ràng buộc protovalidate:**
    - mọi `game_id` có `string.uuid = true`;
    - `MakeMoveRequest.uci` có `string.pattern = "^[a-h][1-8][a-h][1-8][qrbn]?$"`;
    - `JoinRoomRequest.code` có `string.max_len = 32`;
    - `TimeControl.initial_seconds` có `lte = 10800`, `increment_seconds` có `lte = 180`;
    - `PageRequest.page_size` có `lte = 50`;
    - `BuyRequest.item_id` và mọi field của `Loadout` có `max_len = 64`.
- Produces, phần schema:
  - **`settings`:** `key text PK`, `value jsonb NOT NULL`, `updated_at timestamptz NOT NULL`, `updated_by uuid REFERENCES users(id)`.
  - **`games`:**
    - `id uuid PK`;
    - `code text`, có `CONSTRAINT games_code_key UNIQUE (code)`;
    - `creator_id uuid NOT NULL`, `white_id uuid`, `black_id uuid`, đều tham chiếu `users`;
    - `initial_seconds int NOT NULL CHECK (>= 0)`, `increment_seconds int NOT NULL CHECK (>= 0)`;
    - `category text CHECK IN ('bullet','blitz','rapid')`, NULL khi không giới hạn;
    - `rated bool NOT NULL`, kèm `CHECK (NOT rated OR category IS NOT NULL)`;
    - `status text NOT NULL CHECK IN ('waiting','active','finished','aborted')`;
    - `result text CHECK IN ('1-0','0-1','1/2-1/2')`;
    - `termination text`, CHECK theo đúng 11 giá trị ở spec 8.5;
    - `fen text NOT NULL`, `ply int NOT NULL DEFAULT 0`;
    - `white_ms bigint NOT NULL`, `black_ms bigint NOT NULL`;
    - `turn_started_at timestamptz`, `deadline_at timestamptz`;
    - `draw_offer text CHECK IN ('white','black')`;
    - `white_pieces3d`, `white_pieces2d`, `black_pieces3d`, `black_pieces2d`, `board`: các cột `text` tham chiếu `catalog_items(id)`;
    - `version bigint NOT NULL DEFAULT 1`;
    - `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`, `started_at timestamptz`, `ended_at timestamptz`.

    Index: `games_deadline_idx ON games(deadline_at) WHERE status IN ('waiting','active')`; `games_white_idx (white_id, created_at DESC)`; `games_black_idx (black_id, created_at DESC)`.
  - **`game_moves`:** `(game_id, ply)` là PK. Các cột `uci text`, `san text`, `clock_ms bigint`, `created_at`.
  - **`ratings`:** `(user_id, category)` là PK. Các cột `rating int NOT NULL`, `games int NOT NULL DEFAULT 0`, `updated_at`. Index `ratings_category_rating_idx (category, rating DESC)`.
  - **`rating_changes`:** `(game_id, user_id)` là PK. Các cột `category`, `rating_before`, `rating_after`, `delta`, `created_at`.
  - **`point_transactions`:**
    - `id uuid PK`, `user_id uuid NOT NULL`;
    - `delta bigint NOT NULL CHECK (delta <> 0)`;
    - `reason text NOT NULL CHECK IN ('game_win','purchase','admin_adjust','annul')`;
    - `ref text NOT NULL DEFAULT ''`, `created_by uuid`, `created_at`;
    - index `(user_id, created_at DESC)`;
    - trigger `point_transactions_append_only` chặn mọi `UPDATE` và `DELETE` (dùng `-- +goose StatementBegin/End` cho function).
  - **`purchases`:** `(user_id, item_id)` là PK. Các cột `price int NOT NULL`, `created_at`.
  - **`users`:** thêm `current_game_id uuid REFERENCES games(id)`, là ván đang chờ hoặc đang chơi của user.
  - **Down:** gỡ theo thứ tự ngược, bỏ cột `current_game_id` trước.

- [ ] **Step 1: Viết test hỏng** `TestMigrationsUpDown` trong `migrations_test.go` (`package migrations_test`, dùng DB của `testenv.New(t)` để tránh import vòng): chạy toàn bộ migration lên, xuống về version 3, rồi lên lại. Kỳ vọng không lỗi. Thêm `TestPointTransactionsAppendOnly`: `UPDATE point_transactions …` trả lỗi.
- [ ] **Step 2:** Chạy `go test ./db/migrations/ -count=1`. Kỳ vọng FAIL vì chưa có migration 00004.
- [ ] **Step 3:** Sửa proto, viết migration, rồi chạy `make lint-proto && make gen`. Cập nhật mọi chỗ Go đang dùng `Loadout.PieceSet`/`BoardTheme` hoặc `CatalogKind_CATALOG_KIND_PIECE_SET` (nếu có) cho build được.
- [ ] **Step 4:** Chạy `go test ./... -count=1`, `make gen && git diff --exit-code`, và `cd frontend && pnpm -r build`. Kỳ vọng PASS và diff sạch.
- [ ] **Step 5: Commit** `feat(proto,db): hợp đồng lõi ván đấu và schema 00004_game_core`.

---

### Task 4: Luật cờ `internal/chessrules`

**Files:**
- Create: `backend-go/internal/chessrules/rules.go`, `backend-go/internal/chessrules/rules_test.go`
- Modify: `backend-go/go.mod`, `go.sum` (thêm `github.com/corentings/chess/v2 v2.6.1`)

**Interfaces:**
- Produces:
  - `type Color int8` với `White`, `Black`. `func (c Color) Opponent() Color`.
  - `type Outcome int` với `None`, `Checkmate`, `Stalemate`, `Repetition`, `FiftyMoves`, `Insufficient`.
  - `var ErrIllegalMove = errors.New("chessrules: illegal move")`.
  - `type Board struct`, bọc trạng thái của thư viện. Các hàm:
    - `func New() *Board`;
    - `func Replay(ucis []string) (*Board, error)`;
    - `func (b *Board) Turn() Color`, `Ply() int`, `FEN() string`.
  - `type Applied struct { SAN, FEN string; Outcome Outcome }`. Khi `Checkmate`, bên thắng là bên vừa đi.
  - `func (b *Board) Apply(uci string) (Applied, error)`. Nước sai luật hoặc chuỗi hỏng trả `ErrIllegalMove`, và trạng thái không đổi.
  - `func (b *Board) CanMate(c Color) bool` trả `false` khi bên `c` không còn tốt, xe, hậu, và có tối đa một quân nhẹ. Đây là cách tính xấp xỉ của mình; hai mã vẫn tính là đủ quân.
  - `fromFEN(fen string) (*Board, error)` không export, chỉ dùng trong test. Server không có đường nào dựng bàn cờ từ FEN của client.
- Hòa do lặp 3 lần và luật 50 nước (100 nửa nước) được **tự động** báo qua `Outcome` ngay sau nước gây ra. Nếu thư viện chỉ cho phép "claim" thì tự kiểm tra (`EligibleDraws` hoặc đếm vị trí). Chiếu hết có ưu tiên hơn luật 50 nước khi xảy ra cùng một nước.

- [ ] **Step 1: Viết test hỏng** dạng bảng trong `rules_test.go`:
  - `TestFoolsMate`: `f2f3 e7e5 g2g4 d8h4`. Nước cuối trả `Checkmate`, SAN `"Qh4#"`, `Turn()` là `White`.
  - `TestPromotion`: dựng từ FEN có tốt trắng ở e7, ô e8 trống. `e7e8q` có SAN chứa `"e8=Q"`. `e7e8n` hợp lệ (phong cấp dưới). `e7e8` thiếu chữ phong cấp trả `ErrIllegalMove`.
  - `TestCastling`: nhập thành gần (`e1g1`) và xa (`e1c1`) hợp lệ ở FEN chuẩn bị sẵn. Nhập thành khi ô đi qua bị chiếu trả `ErrIllegalMove`. Nhập thành sau khi vua đã đi rồi quay về trả `ErrIllegalMove`.
  - `TestEnPassant`: bắt qua đường hợp lệ ngay sau nước tốt đi 2 ô; một nước sau thì trả `ErrIllegalMove`.
  - `TestThreefoldRepetition`: `g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8`. Nước thứ 8 trả `Repetition`, các nước trước trả `None`.
  - `TestFiftyMoveRule`: FEN có halfmove clock 99, nước tiếp theo không ăn quân và không đi tốt trả `FiftyMoves`.
  - `TestStalemate`: FEN có một nước dẫn tới hết nước đi, trả `Stalemate`.
  - `TestInsufficientAfterCapture`: FEN K+N vs K+N; nước ăn mã còn lại trả `Insufficient`.
  - `TestIllegalInputs`: `"e2e5"`, `"zz"`, `"e7e5"` khi đang lượt trắng, `""` đều trả `ErrIllegalMove`, và `FEN()` không đổi.
  - `TestReplay`: `Replay` của chuỗi fool's mate có `Ply() == 4`. Chuỗi chứa nước sai trả lỗi.
  - `TestCanMate`: chỉ có vua → `false`; K+N → `false`; K+B → `false`; K+P → `true`; K+R → `true`; K+N+N → `true`.
- [ ] **Step 2:** Chạy `go test ./internal/chessrules/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt** bằng `corentings/chess/v2` với ký pháp UCI. Không để kiểu của thư viện lộ ra ngoài package.
- [ ] **Step 4:** Chạy lại lệnh ở Step 2. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(chessrules): luật cờ phía server, tự hòa lặp 3 lần và luật 50 nước`.

---

### Task 5: Đồng hồ và Elo thuần (`internal/clock`, `internal/rating`)

**Files:**
- Create: `backend-go/internal/clock/clock.go`, `clock_test.go`, `backend-go/internal/rating/rating.go`, `rating_test.go`
- Delete: `backend-go/internal/clock/doc.go` và `backend-go/internal/rating/doc.go` nếu trùng nội dung với package comment mới

**Interfaces:**
- Produces, package `clock`:
  - `type Control struct { Initial, Increment time.Duration }`, `func (c Control) Unlimited() bool`.
  - `type State struct { WhiteMs, BlackMs int64; Ply int; TurnStartedAt time.Time }`.
  - `type Result struct { WhiteMs, BlackMs, MoverMs int64; Flagged bool; Deadline *time.Time }`.
  - `func OnMove(c Control, s State, now time.Time, firstMove time.Duration) Result`. Bên đi là trắng khi `Ply` chẵn.
    - **Ply < 2:** không trừ, không cộng increment.
    - **Ply ≥ 2 và có giới hạn giờ:** `rem = moverMs − ms(now − TurnStartedAt)`, với phần thời gian trôi qua chặn dưới ở 0. Nếu `rem ≤ 0` thì `Flagged = true` và `MoverMs = 0`, các giá trị khác giữ nguyên. Ngược lại `moverMs = rem + increment`.
    - **Không giới hạn:** không bao giờ trừ giờ.
    - **`Deadline` cho lượt kế tiếp:** nếu `Ply+1 < 2` thì là `now + firstMove`; nếu không giới hạn thì `nil`; còn lại là `now + giờ còn lại của bên kế tiếp`.
- Produces, package `rating`:
  - `type Category string`, với `Bullet = "bullet"`, `Blitz = "blitz"`, `Rapid = "rapid"`, `var All = []Category{Bullet, Blitz, Rapid}`.
  - `func CategoryOf(initialSec, incSec uint32) (Category, bool)`. Trả `false` khi cả hai bằng 0.
  - `func (c Category) Proto() monarchv1.RatingCategory`, `func FromProto(monarchv1.RatingCategory) (Category, bool)`.
  - `const Initial = 1200`.
  - `func KFactor(rating, games int) int` và `func Delta(rating, games, opp int, score float64) int` (dùng `math.Round`).

- [ ] **Step 1: Viết test hỏng.**
  - `TestOnMove` (bảng, `firstMove = 30s`, `t0` cố định):
    - ply 0, thể thức 180+2, đi sau 10 giây: hai bên vẫn 180000, `Deadline = now+30s`;
    - ply 1, đi sau 5 giây: hai bên vẫn 180000, `Deadline = now+180000ms`;
    - ply 2, trắng 180000, sau 1500 ms: trắng 180500, `MoverMs = 180500`, `Deadline = now+giờ của đen`;
    - ply 3, đen 1000 ms, sau đúng 1000 ms: `Flagged`;
    - ply 3, đen 1000 ms, sau 999 ms: đen 1 + 2000 = 2001;
    - không giới hạn, ply 5: `Deadline == nil`, giờ hai bên 0;
    - không giới hạn, ply 0: `Deadline = now+30s`.
  - `TestCategoryOf`:
    - `(60,0)` và `(120,1)` là `Bullet`;
    - `(180,0)` và `(300,3)` là `Blitz`;
    - `(480,0)`, `(600,0)` và `(900,10)` là `Rapid`;
    - `(0,0)` trả `false`.
  - `TestKFactor`: `(1200,0)` → 40; `(1200,29)` → 40; `(1200,30)` → 20; `(2399,100)` → 20; `(2400,100)` → 10.
  - `TestDelta`: `Delta(1200,0,1200,1) == 20`; `Delta(1200,0,1200,0.5) == 0`; `Delta(1500,40,1200,0) == -17`; `Delta(2400,100,2400,1) == 5`.
- [ ] **Step 2:** Chạy `go test ./internal/clock/ ./internal/rating/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy lại lệnh ở Step 2. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(clock,rating): tính đồng hồ và Elo phía server`.

---

### Task 6: Cài đặt và sổ điểm (`internal/settings`, `internal/points`)

**Files:**
- Create: `backend-go/db/queries/settings.sql`, `backend-go/db/queries/points.sql`, `backend-go/internal/settings/settings.go`, `settings_test.go`, `backend-go/internal/points/points.go`, `points_test.go`
- Regenerate: `backend-go/internal/store/**`

**Interfaces:**
- Produces, package `settings`:
  - `type TimeControl struct { InitialSeconds, IncrementSeconds uint32 }`.
  - `type Snapshot struct { TimeControls []TimeControl; WinPoints, DailyWinPointsCap int64; DisconnectTimeout, FirstMoveTimeout, RoomExpiry time.Duration }`.
  - `func Defaults() Snapshot`, theo giá trị ở Global Constraints.
  - `func (s Snapshot) Allows(tc TimeControl) bool` chỉ xét danh sách thể thức; phòng không giới hạn do bên gọi tự xử lý.
  - `func NewStore(q *store.Queries, ttl time.Duration, log *slog.Logger) *Store`. TTL ≤ 0 nghĩa là 5 giây.
  - `func (s *Store) Get(ctx) (Snapshot, error)`. Các dòng trong bảng `settings` ghi đè mặc định theo khoá:
    - `time_controls`: mảng `{initial_seconds, increment_seconds}`;
    - `win_points`, `daily_win_points_cap`;
    - `disconnect_timeout_seconds`, `first_move_timeout_seconds`;
    - `room_expiry_minutes`.

    Giá trị sai kiểu hoặc ngoài khoảng (số âm, mảng rỗng) thì ghi log cảnh báo và giữ mặc định.
- Produces, package `points`:
  - Các hằng `ReasonGameWin = "game_win"`, `ReasonPurchase = "purchase"`, `ReasonAdminAdjust = "admin_adjust"`, `ReasonAnnul = "annul"`.
  - `type Entry struct { UserID uuid.UUID; Delta int64; Reason, Ref string; CreatedBy *uuid.UUID; Now time.Time }`.
  - `func Apply(ctx, q *store.Queries, e Entry) (balance int64, err error)`: chèn `point_transactions`, rồi `UPDATE users SET points = points + delta … RETURNING points`. `q` phải gắn với transaction của bên gọi.
  - `func AwardWin(ctx, q *store.Queries, userID, gameID uuid.UUID, s settings.Snapshot, now time.Time) (awarded, balance int64, err error)`:
    - khoá dòng user (`LockUser … FOR UPDATE`);
    - tính tổng `game_win` từ `DayStartVN(now)`;
    - cộng `min(WinPoints, cap − đã nhận)` nếu lớn hơn 0, với `ref = gameID`;
    - nếu không cộng thì không ghi dòng nào.
  - `func DayStartVN(now time.Time) time.Time`.

- [ ] **Step 1: Viết test hỏng** (integration, `testenv.New`):
  - `TestSettingsDefaultsAndOverride`: bảng rỗng thì `Get` bằng `Defaults()`. Chèn `win_points = 25` thì sau khi hết TTL (tạo store mới) `WinPoints == 25`. Chèn `first_move_timeout_seconds = "abc"` thì giữ 30 giây.
  - `TestAwardWinDailyCap`: 10 lần `AwardWin` cộng đủ 100; lần thứ 11 trả `awarded == 0` và không có dòng mới.
  - `TestAwardWinPartialCap`: cap 15, thắng 10: lần 1 được 10, lần 2 được 5, lần 3 được 0.
  - `TestAwardWinVNDayBoundary`: thắng lúc `16:59:59Z` và `17:00:00Z` cùng ngày UTC thì tính vào hai ngày Việt Nam khác nhau, mỗi ngày giới hạn riêng.
  - `TestApplyBalanceMatchesLedger`: sau một chuỗi `Apply` âm dương, `users.points` bằng tổng `delta`.
- [ ] **Step 2:** Chạy `go test ./internal/settings/ ./internal/points/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Viết query, chạy `make gen-go`, rồi cài đặt.
- [ ] **Step 4:** Chạy lại lệnh ở Step 2. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(settings,points): cấu hình có mặc định và sổ điểm append-only có giới hạn ngày`.

---

### Task 7: Cửa hàng, loadout và `GetMe` đầy đủ

**Files:**
- Create: `backend-go/db/queries/shop.sql`, `backend-go/db/queries/ratings.sql`, `backend-go/internal/shop/service.go`, `backend-go/internal/shop/service_test.go`, `backend-go/internal/testenv/player.go`
- Modify: `backend-go/internal/account/service.go`, `account/service_test.go`, `internal/apperr/apperr.go`, `internal/auth/interceptor.go` (`PublicProcedures`), `internal/ratelimit/interceptor.go` (luật), `internal/app/app.go`

**Interfaces:**
- Consumes: `points.Apply` (Task 6), `realtime.Bus.Publish` (giai đoạn 1), `app.New` (Task 1).
- Produces:
  - `shop.NewService(shop.Deps{Pool *pgxpool.Pool; Queries *store.Queries; Bus *realtime.Bus; Now func() time.Time; Log *slog.Logger}) *shop.Service`, được nối trong `app.New`.
  - **`ListCatalog`** là public: thêm vào `auth.PublicProcedures`. Trả các vật phẩm `enabled`, sắp theo kind (`pieces3d`, `pieces2d`, `boards`) rồi `sort_order`. `owned = is_default OR đã mua`. Khách chưa đăng nhập thì `owned` luôn `false`.
  - **`Buy`:**
    - khoá dòng user;
    - vật phẩm không tồn tại hoặc bị tắt → `NotFound` (`MsgItemNotFound`);
    - vật phẩm mặc định hoặc đã mua → `AlreadyExists` (`MsgItemOwned`);
    - thiếu điểm → `FailedPrecondition` (`MsgNotEnoughPoints`);
    - hợp lệ: ghi `purchases` cùng `points.Apply` với `-price` và lý do `purchase`, `ref = item_id`;
    - sau khi commit, publish `PointsChanged{delta, balance, reason: "purchase"}` lên `user:{id}`.
  - **`GetPointHistory`:** mới nhất trước, `page` mặc định 1, `page_size` mặc định 20, kèm `balance`.
  - **`account.SetLoadout`:**
    - field rỗng thì đặt về NULL (dùng vật phẩm mặc định);
    - id không đúng kind → `InvalidArgument` (`MsgItemWrongKind`);
    - chưa sở hữu → `FailedPrecondition` (`MsgItemNotOwned`);
    - vật phẩm đã mua nhưng sau đó bị tắt vẫn được dùng.
  - **`me()`** trả thêm:
    - `loadout` đã quy về id mặc định khi NULL;
    - `ratings` cho đủ 3 thể thức, thể thức chưa có dòng thì là 1200 với 0 ván;
    - `active_game_id` từ `users.current_game_id`.
  - **Thông điệp mới trong `apperr`:**
    - `MsgItemNotFound = "Không tìm thấy vật phẩm."`;
    - `MsgItemOwned = "Bạn đã sở hữu vật phẩm này."`;
    - `MsgNotEnoughPoints = "Bạn không đủ điểm để mua vật phẩm này."`;
    - `MsgItemNotOwned = "Bạn chưa sở hữu vật phẩm này."`;
    - `MsgItemWrongKind = "Vật phẩm không đúng loại."`.
  - **Luật rate limit:** `ShopServiceBuyProcedure` giới hạn `buy:user` 30 lần/phút theo user.
  - **`testenv.Player`:**
    - tạo bằng `(*API).NewPlayer(t, name string, opts ...PlayerOption) *Player`, với option `testenv.Verified()`;
    - các field: `ID uuid.UUID`, `HTTP *http.Client`, `Account`, `Shop` và `Game` (client Connect, có Origin `BrowserOrigin` và cookie riêng);
    - `(*Player).Grant(t, pts int64)` gọi `points.Apply` với lý do `admin_adjust`;
    - `(*Player).Dial(t) *testenv.WS` dùng `IssueTicket` rồi dial `/ws`;
    - `WS` có `Next(t) *monarchv1.ServerEvent` (timeout 5 giây, bỏ qua `hello`), `WaitFor(t, pred func(*monarchv1.ServerEvent) bool) *monarchv1.ServerEvent`, `Close()`.

- [ ] **Step 1: Viết test hỏng.** Mọi test lấy id vật phẩm qua `ListCatalog` (vật phẩm đầu tiên có `price > 0` và `!is_default` của mỗi kind), không ghi cứng.
  - `TestListCatalogGuestAndOwned`: khách thấy danh sách sắp đúng thứ tự và `owned` toàn `false`. Người đã đăng nhập thấy mọi vật phẩm `is_default` có `owned = true`.
  - `TestBuyFlow`: `Grant(50)`, mua vật phẩm giá P. Số dư bằng `50 − P`, vật phẩm có `owned = true`, lịch sử có dòng `-P` với lý do `purchase`. WebSocket nhận `PointsChanged` có `balance = 50 − P`.
  - `TestBuyErrors`:
    - không đủ điểm → `FailedPrecondition`, không có dòng mới;
    - mua lần 2 → `AlreadyExists`;
    - mua vật phẩm mặc định → `AlreadyExists`;
    - vật phẩm đang `enabled = false` → `NotFound`.
  - `TestBuyConcurrent`: `Grant` đúng giá vật phẩm A, chạy song song mua A và B (B có giá dương). Đúng một lệnh thành công, số dư ≥ 0, số dòng `purchases` bằng 1.
  - `TestSetLoadout`:
    - id chưa sở hữu → `FailedPrecondition`;
    - id `pieces2d` đặt vào `pieces_3d` → `InvalidArgument`;
    - sau khi mua thì đặt được, `GetMe` phản ánh đúng;
    - gửi `""` thì `GetMe` trả lại id mặc định.
  - `TestGetMeRatingsAndActiveGame`: user mới có đủ 3 rating 1200 với 0 ván, và `active_game_id` rỗng.
- [ ] **Step 2:** Chạy `go test ./internal/shop/ ./internal/account/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Viết query, chạy `make gen-go`, cài đặt và nối vào `app.New`.
- [ ] **Step 4:** Chạy `go test ./... -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(shop,account): cửa hàng, loadout 3 nhóm, GetMe đầy đủ`.

---

### Task 8: Phòng riêng: `CreateRoom`, `JoinRoom`, `GetGame`, `ListMyGames`

**Files:**
- Create: `backend-go/db/queries/games.sql`, `backend-go/internal/game/{service,room,convert,code}.go`, `backend-go/internal/game/room_test.go`
- Modify: `internal/apperr/apperr.go`, `internal/ratelimit/interceptor.go`, `internal/app/app.go`

**Interfaces:**
- Consumes:
  - `settings.Store.Get`, `settings.Snapshot.Allows` (Task 6);
  - `rating.CategoryOf` (Task 5);
  - `chessrules.New().FEN()` (Task 4), dùng làm FEN khởi đầu;
  - `realtime.GameTopic`, `Bus.JoinTopic`, `Bus.Publish`, `realtime.TopicLookup` (Task 2);
  - `testenv.Player` (Task 7).
- Produces:
  - `game.NewService(game.Deps{Pool *pgxpool.Pool; Queries *store.Queries; Bus *realtime.Bus; Settings *settings.Store; Now func() time.Time; Log *slog.Logger}) *game.Service`, cài đặt `monarchv1connect.GameServiceHandler`. Các RPC chưa làm (`ListLiveGames`, `WatchGame`, `UnwatchGame`) vẫn trả `Unimplemented` cho đến giai đoạn 3.
  - `game.TopicLookup{Queries *store.Queries}` cài đặt `realtime.TopicLookup`: trả `GameTopic(current_game_id)` nếu user có ván. Được nối vào `HubOptions.Topics`.
  - `game.NormalizeCode(s string) string` và `newRoomCode() (string, error)`. Sinh mã bằng `crypto/rand`; nếu trùng `games_code_key` thì thử lại tối đa 3 lần.
  - `toProto(g store.Game, white, black *store.User, moves []store.GameMove, viewer uuid.UUID) *monarchv1.Game`. `code` chỉ có khi `viewer` là người chơi **và** ván đang `waiting`.
  - **`CreateRoom`** (trong transaction, khoá dòng user):
    - thể thức `0+0` kèm `rated` → `InvalidArgument` (`MsgUnlimitedCasual`);
    - thể thức khác `0+0` mà không nằm trong danh sách → `InvalidArgument` (`MsgBadTimeControl`);
    - `rated` khi chưa xác minh email → `PermissionDenied` (`MsgVerifyForRated`);
    - đang có `current_game_id` → `FailedPrecondition` (`MsgHasActiveGame`);
    - màu theo `preferred_color`, `UNSPECIFIED` thì chọn ngẫu nhiên bằng `crypto/rand`;
    - ván mới ở trạng thái `waiting`, `deadline_at = now + RoomExpiry`, `white_ms = black_ms = initial × 1000`;
    - snapshot bộ quân của người tạo vào cột theo màu của họ; `board` lấy theo người tạo (đã quy về mặc định);
    - đặt `current_game_id`;
    - sau khi commit thì gọi `JoinTopic(creator, GameTopic(id))`.
  - **`JoinRoom`** (khoá dòng `games` theo code, rồi dòng user):
    - không tìm thấy hoặc ván không còn `waiting` → `NotFound` (`MsgRoomNotFound`);
    - tự vào phòng của mình → `FailedPrecondition` (`MsgOwnRoom`);
    - ván rated mà chưa xác minh email → `PermissionDenied`;
    - đang có ván khác → `FailedPrecondition`;
    - hợp lệ: điền màu còn trống, snapshot bộ quân, chuyển `status = active`, `started_at = turn_started_at = now`, `deadline_at = now + FirstMoveTimeout`, `version + 1`;
    - sau khi commit: `JoinTopic(joiner)`, rồi publish `GameStarted{game}` lên `user:{white}`, `user:{black}` và `game:{id}`.
  - **`GetGame`:** cần đăng nhập. Ván không tồn tại → `NotFound` (`MsgGameNotFound`). Trả kèm toàn bộ nước đi và `server_time = now`.
  - **`ListMyGames`:** các ván mà caller là trắng hoặc đen, mới nhất trước, có lọc theo `status`, không kèm nước đi.
  - **Thông điệp mới trong `apperr`:**
    - `MsgUnlimitedCasual = "Ván không giới hạn thời gian luôn là ván thường."`;
    - `MsgBadTimeControl = "Thể thức thời gian không hợp lệ."`;
    - `MsgVerifyForRated = "Bạn cần xác minh email để chơi ván tính Elo."`;
    - `MsgHasActiveGame = "Bạn đang có một ván chưa kết thúc."`;
    - `MsgRoomNotFound = "Không tìm thấy phòng hoặc phòng đã bắt đầu."`;
    - `MsgOwnRoom = "Bạn không thể vào phòng của chính mình."`;
    - `MsgGameNotFound = "Không tìm thấy ván đấu."`.
  - **Luật rate limit:** `GameServiceCreateRoomProcedure` giới hạn `create-room:user` 20 lần/phút; `GameServiceJoinRoomProcedure` giới hạn `join-room:user` 30 lần/phút.

- [ ] **Step 1: Viết test hỏng** trong `room_test.go`, dùng `testenv.NewClock`:
  - `TestCreateJoinRoom`:
    - A tạo phòng 180+2 casual, chọn trắng. Mã khớp `^[2-9A-HJKMNP-Z]{8}$`.
    - B vào bằng mã viết thường có chèn `-` và khoảng trắng.
    - `GetGame` của cả hai: `status ACTIVE`, A trắng, B đen, `deadline_at = now+30s`, `clock` là 180000/180000, `category BLITZ`.
    - `code` rỗng sau khi bắt đầu. `GetMe().active_game_id` của cả hai bằng id ván.
  - `TestCreateRoomValidation`: `420+0` → `InvalidArgument`; `0+0` rated → `InvalidArgument`; rated khi chưa xác minh → `PermissionDenied`; `0+0` casual → thành công với `category UNSPECIFIED`.
  - `TestOneGameAtATime`: A đang có phòng chờ thì tạo phòng thứ hai → `FailedPrecondition`; A vào phòng của C → `FailedPrecondition`.
  - `TestCreateRoomConcurrent`: A gọi song song 2 `CreateRoom`. Đúng 1 thành công, lệnh kia nhận `FailedPrecondition`.
  - `TestJoinRace`: B và C cùng vào một mã song song. Đúng 1 thành công, lệnh kia nhận `NotFound` hoặc `FailedPrecondition`.
  - `TestCodeHiddenFromNonParticipants`: C gọi `GetGame` một phòng đang chờ thì `code` rỗng; A gọi thì thấy mã.
  - `TestGameStartedEvents`:
    - A mở WebSocket trước khi tạo phòng; B mở WebSocket trước khi vào.
    - Cả hai nhận `GameStarted` trên `user:{id}`.
    - Sau đó test publish thẳng một `ServerEvent` lên `GameTopic(id)` bằng `api.App.Bus`. Cả hai nhận được, chứng minh `JoinTopic` đã hoạt động.
    - Kết nối WebSocket mở **sau khi** ván bắt đầu cũng nhận được sự kiện `game:` nhờ `TopicLookup`.
  - `TestLoadoutSnapshot`: A đã mua và đặt bộ 3D không mặc định. `Game.loadout.white_pieces_3d` bằng id đó. `board` là mặt bàn của A.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Viết query, chạy `make gen-go`, cài đặt, nối `game.Service` và `game.TopicLookup` vào `app.New`.
- [ ] **Step 4:** Chạy `go test ./... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): phòng riêng bằng mã, GetGame, ListMyGames`.

---

### Task 9: `MakeMove` và kết thúc ván (Elo, điểm, sự kiện)

**Files:**
- Create: `backend-go/internal/game/{move,finish}.go`, `backend-go/internal/game/move_test.go`
- Modify: `backend-go/db/queries/games.sql`, `backend-go/db/queries/ratings.sql`, `internal/apperr/apperr.go`

**Interfaces:**
- Consumes:
  - `chessrules.Replay`, `Board.Apply`, `Board.CanMate`, `chessrules.Outcome` (Task 4);
  - `clock.OnMove` (Task 5);
  - `rating.KFactor`, `rating.Delta` (Task 5);
  - `points.AwardWin` (Task 6).
- Produces, dùng ở các Task 10–12:
  - `type outcome struct { Status string; Result string; Termination string }`. `Status` là `"finished"` hoặc `"aborted"`; `Result` là `"1-0"`, `"0-1"`, `"1/2-1/2"` hoặc rỗng.
  - `func (s *Service) finish(ctx, tx pgx.Tx, g store.Game, o outcome, now time.Time) (ended, error)`. Trong cùng transaction:
    1. cập nhật ván: `status`, `result`, `termination`, `ended_at`; đặt `deadline_at` và `draw_offer` về NULL; `version + 1`;
    2. đặt `current_game_id = NULL` cho cả hai người chơi, khoá các dòng user theo id tăng dần;
    3. nếu `finished && rated`: tạo dòng `ratings` còn thiếu với 1200, khoá theo `user_id` tăng dần, tính delta cho cả hai bằng rating và số ván trước ván này, cập nhật `rating`, `games + 1`, ghi 2 dòng `rating_changes`;
    4. nếu có người thắng, và không rơi vào trường hợp (`termination ∈ {resign, abandon}` và `ply < 20`), thì gọi `points.AwardWin(winner, gameID)`.
  - `type ended struct { Game store.Game; WhiteDelta, BlackDelta int32; Winner uuid.UUID; Awarded, Balance int64 }`. `Winner` là `uuid.Nil` khi hòa hoặc huỷ.
  - `func (s *Service) announceEnd(ctx, e ended)`, gọi sau khi commit:
    - publish `GameEnded{game_id, result, termination, white_rating_delta, black_rating_delta, points_awarded, version}` lên `game:{id}`;
    - nếu `Awarded > 0`, publish `PointsChanged{delta: Awarded, balance, reason: "game_win"}` lên `user:{winner}`;
    - cuối cùng `LeaveTopic` cho cả hai người chơi.
  - `func lossOutcome(loser chessrules.Color, winnerCanMate bool, termination string) outcome`: hàm thuần, dùng chung cho hết giờ (`timeout`) và mất kết nối (`abandon`). Trả bên kia thắng, hoặc `1/2-1/2` nếu bên thắng không đủ quân chiếu hết; termination giữ nguyên theo tham số.
  - **`MakeMove`** (transaction, `SELECT … FOR UPDATE` dòng `games`):
    - ván không `active` → `FailedPrecondition` (`MsgGameNotActive`);
    - caller không phải người chơi → `PermissionDenied` (`MsgNotAPlayer`);
    - chưa đến lượt → `FailedPrecondition` (`MsgNotYourTurn`);
    - `expected_ply ≠ ply` → `Aborted` (`MsgStalePosition`);
    - replay các nước đã lưu, rồi gọi `clock.OnMove`. Nếu `Flagged`: `finish` với `lossOutcome(mover, CanMate(opponent), "timeout")`, commit, `announceEnd`, rồi trả `FailedPrecondition` (`MsgFlagged`);
    - `Apply` lỗi → `InvalidArgument` (`MsgIllegalMove`), rollback;
    - nước hợp lệ: ghi `game_moves` với `clock_ms = MoverMs`; cập nhật `fen`, `ply + 1`, giờ hai bên, `turn_started_at = now`, `deadline_at`, `version + 1`; xoá `draw_offer` nếu lời mời là của đối thủ;
    - `Outcome ≠ None` thì gọi `finish`: chiếu hết thì bên vừa đi thắng, các outcome còn lại là hòa với termination tương ứng;
    - sau khi commit: publish `MoveMade{game_id, move, fen, clock, server_time: now, version}` lên `game:{id}`, rồi gọi `announceEnd` nếu ván đã kết thúc;
    - trả về snapshot `Game`.
  - **Thông điệp mới trong `apperr`:**
    - `MsgGameNotActive = "Ván đấu không còn diễn ra."`;
    - `MsgNotAPlayer = "Bạn không phải người chơi trong ván này."`;
    - `MsgNotYourTurn = "Chưa đến lượt bạn."`;
    - `MsgStalePosition = "Thế cờ đã thay đổi, vui lòng tải lại ván."`;
    - `MsgFlagged = "Bạn đã hết giờ."`;
    - `MsgIllegalMove = "Nước đi không hợp lệ."`.

- [ ] **Step 1: Viết test hỏng** trong `move_test.go`. Dùng helper `startGame(t, api, tc, rated) (white, black *testenv.Player, gameID)` đặt trong file test; ván rated thì cả hai người chơi được `Verified()`.
  - `TestFoolsMateCasual`:
    - đi `f2f3 e7e5 g2g4 d8h4`;
    - nước cuối trả `Game` với `status FINISHED`, `BLACK_WINS`, `CHECKMATE`;
    - WebSocket của trắng nhận lần lượt 4 `MoveMade` với `version` tăng dần, rồi `GameEnded`;
    - đen nhận `PointsChanged` với `delta = 10`;
    - `active_game_id` của cả hai rỗng;
    - rating không đổi vì ván casual.
  - `TestRatedGameUpdatesRatings`: ván 180+0 rated, đi fool's mate. Đen có blitz 1220 sau 1 ván, trắng 1180 sau 1 ván, có 2 dòng `rating_changes`, `GameEnded` mang +20 cho đen và −20 cho trắng.
  - `TestMakeMoveGuards`:
    - người ngoài ván → `PermissionDenied`;
    - đi sai lượt → `FailedPrecondition`;
    - `expected_ply` sai → `Aborted`;
    - `e2e5` → `InvalidArgument`, và `version` không đổi.
  - `TestClockDeduction`: thể thức 180+2, ply 0 và 1 đi ngay. Đồng hồ giả tiến 1500 ms, trắng đi. `MoveMade.clock.white_ms == 180500`, `black_ms == 180000`, `deadline_at = now + 180000ms`.
  - `TestMoveAfterFlagRejected`: thể thức 60+0, đi đến ply 2. Đồng hồ giả tiến 61 giây, trắng đi. Trả `FailedPrecondition`; ván `FINISHED`, `BLACK_WINS`, `TIMEOUT`; nước vừa gửi không được ghi.
  - `TestConcurrentMoves`: trắng gửi song song `e2e4` và `d2d4` cùng `expected_ply = 0`. Đúng 1 thành công, request kia nhận `Aborted` hoặc `FailedPrecondition`; `game_moves` có đúng 1 dòng.
  - `TestLossOutcome` (unit): `lossOutcome(White, true, "timeout")` cho `0-1`; `lossOutcome(White, false, "abandon")` cho `1/2-1/2`, và termination vẫn là `abandon`.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run 'Fools|Rated|Guards|Clock|Flag|Concurrent|LossOutcome' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy `go test ./internal/game/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): MakeMove có đồng hồ server, kết thúc ván cập nhật Elo và điểm`.

---

### Task 10: Đầu hàng, xin hòa, huỷ ván

**Files:**
- Create: `backend-go/internal/game/actions.go`, `backend-go/internal/game/actions_test.go`
- Modify: `backend-go/db/queries/games.sql`, `internal/apperr/apperr.go`, `internal/ratelimit/interceptor.go`

**Interfaces:**
- Consumes: `finish`, `announceEnd`, `lossOutcome` (Task 9).
- Produces:
  - **`Resign`:**
    - ván phải `active` và caller là người chơi;
    - `ply < 2` → `FailedPrecondition` (`MsgUseAbort`);
    - hợp lệ: `finish` với đối thủ thắng, termination `resign`.
  - **`OfferDraw`:**
    - ván phải `active`, `ply ≥ 2`, caller là người chơi;
    - đã có lời mời của chính mình → `FailedPrecondition` (`MsgDrawAlreadyOffered`);
    - đối thủ đang mời → coi là đồng ý (`finish` hòa, termination `agreement`);
    - còn lại: đặt `draw_offer`, `version + 1`, sau khi commit publish `DrawOffered{game_id, by}`.
  - **`RespondDraw(accept)`:**
    - không có lời mời của đối thủ → `FailedPrecondition` (`MsgNoDrawOffer`);
    - `accept` → `finish` hòa, termination `agreement`;
    - từ chối → xoá lời mời, `version + 1`, publish `DrawDeclined{game_id, by: người từ chối}`.
  - **`Abort`:**
    - phòng `waiting` và caller là người tạo → `aborted`;
    - ván `active` mà caller chưa đi nước nào (trắng khi `ply == 0`, đen khi `ply ≤ 1`) → `aborted`;
    - ván đã kết thúc → `FailedPrecondition` (`MsgGameNotActive`);
    - còn lại → `FailedPrecondition` (`MsgCannotAbort`);
    - mọi trường hợp huỷ đều đi qua `finish` với `outcome{Status: "aborted", Termination: "aborted"}`, không tính Elo, không cộng điểm.
  - **Thông điệp mới trong `apperr`:**
    - `MsgUseAbort = "Ván chưa bắt đầu, hãy dùng Huỷ ván."`;
    - `MsgDrawAlreadyOffered = "Bạn đã gửi lời mời hòa."`;
    - `MsgNoDrawOffer = "Không có lời mời hòa nào."`;
    - `MsgCannotAbort = "Không thể huỷ ván khi bạn đã đi nước."`.
  - **Luật rate limit:** `GameServiceOfferDrawProcedure` giới hạn `offer-draw:user` 10 lần/phút.

- [ ] **Step 1: Viết test hỏng** trong `actions_test.go`:
  - `TestResignAntiFarm`:
    - đầu hàng ở ply 4: ván `FINISHED` với termination `RESIGN`, bên thắng không được điểm (không có `PointsChanged`, số dư không đổi);
    - một ván khác đi 20 ply rồi đầu hàng: bên thắng được 10 điểm. Chuỗi 20 ply ghi cứng trong test và không được lặp vị trí, vì lặp 3 lần sẽ tự xử hòa.
  - `TestResignTooEarly`: đầu hàng ở ply 1 → `FailedPrecondition`.
  - `TestDrawOfferDeclineAccept`:
    - trắng mời hòa: đen nhận `DrawOffered{by: WHITE}`, `GetGame.draw_offer == WHITE`;
    - trắng mời lần nữa → `FailedPrecondition`;
    - đen từ chối: trắng nhận `DrawDeclined{by: BLACK}`;
    - trắng mời lại, đen đồng ý: `DRAW` với termination `AGREEMENT`, không ai được điểm.
  - `TestDrawOfferExpiresOnOpponentMove`: trắng mời hòa, đen đi một nước. `draw_offer == UNSPECIFIED`, và `RespondDraw` của đen → `FailedPrecondition`.
  - `TestMutualOfferIsAgreement`: trắng mời, đen gọi `OfferDraw`. Ván kết thúc với termination `AGREEMENT`.
  - `TestAbortRules`:
    - trắng huỷ ở ply 0 → `ABORTED`;
    - đen huỷ ở ply 1 → `ABORTED`;
    - trắng huỷ ở ply 1 → `FailedPrecondition`;
    - người tạo huỷ phòng chờ → `ABORTED`;
    - ván rated bị huỷ thì rating không đổi;
    - sau khi huỷ, `active_game_id` rỗng và người chơi tạo được phòng mới.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run 'Resign|Draw|Mutual|Abort' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy `go test ./internal/game/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): đầu hàng, xin hòa, huỷ ván`.

---

### Task 11: Worker quét hạn chót

**Files:**
- Create: `backend-go/internal/game/sweeper.go`, `backend-go/internal/game/sweeper_test.go`
- Modify: `backend-go/db/queries/games.sql`, `internal/app/app.go`

**Interfaces:**
- Consumes: `finish`, `announceEnd`, `lossOutcome` (Task 9); `chessrules.Replay`, `CanMate`.
- Produces:
  - `game.NewSweeper(s *Service, interval time.Duration) *Sweeper`. `interval ≤ 0` nghĩa là 250 ms.
  - `(*Sweeper).Tick(ctx) (ended int, err error)`:
    - lấy tối đa 50 id có `status IN ('waiting','active') AND deadline_at <= @now`;
    - mỗi id chạy trong transaction riêng, khoá bằng `SELECT … FOR UPDATE SKIP LOCKED` và kiểm tra lại điều kiện; dòng đã bị khoá hoặc không còn hết hạn thì bỏ qua;
    - phân loại kết quả:
      - `waiting` → `aborted`;
      - `active` với `ply < 2` → `aborted`;
      - `active` với `ply ≥ 2` → `lossOutcome(bên đang tới lượt, CanMate(bên kia), "timeout")`;
    - sau khi commit thì `announceEnd`.
  - `(*Sweeper).Run(ctx) error` gọi `Tick` theo chu kỳ cho đến khi ctx bị huỷ. Lỗi được ghi log, vòng lặp không dừng.
  - `App.Sweeper *game.Sweeper`, được đăng ký vào danh sách worker của `App`.

- [ ] **Step 1: Viết test hỏng** trong `sweeper_test.go` (workers tắt, gọi `Tick` trực tiếp qua `api.App.Sweeper`):
  - `TestSweeperTimeout`: thể thức 60+0, đi đến ply 2. Đồng hồ giả tiến 60 giây, `Tick` trả 1. Ván `FINISHED`, `BLACK_WINS`, `TIMEOUT`, và WebSocket nhận `GameEnded`.
  - `TestSweeperFirstMoveAbort`: ván vừa bắt đầu (ply 0), tiến 31 giây rồi `Tick` → `ABORTED`. Ván khác ở ply 1, tiến 31 giây → `ABORTED`. Rating không đổi.
  - `TestSweeperWaitingRoomExpiry`: phòng chờ, tiến 30 phút rồi `Tick` → `ABORTED`, và người tạo tạo được phòng mới.
  - `TestSweeperIgnoresFuture`: ván còn hạn thì `Tick` trả 0.
  - `TestSweeperConcurrentTicks`: một ván rated đã hết hạn, gọi `Tick` song song từ 2 `Sweeper` khác nhau trên cùng service. Tổng `ended == 1`, mỗi người chơi có đúng 1 dòng `rating_changes`, và WebSocket chỉ nhận 1 `GameEnded` trong 1 giây.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run Sweeper -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Cài đặt và đăng ký trong `app.New`.
- [ ] **Step 4:** Chạy `go test ./internal/game/ ./internal/app/ -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): worker quét hết giờ, đi nước đầu và phòng chờ hết hạn`.

---

### Task 12: Worker theo dõi mất kết nối

**Files:**
- Create: `backend-go/internal/game/abandon.go`, `backend-go/internal/game/abandon_test.go`
- Modify: `backend-go/db/queries/games.sql`, `internal/app/app.go`

**Interfaces:**
- Consumes: `realtime.OnlineMany` (Task 2); `finish`, `announceEnd`, `lossOutcome` (Task 9); `settings.Snapshot.DisconnectTimeout`.
- Produces:
  - `game.NewAbandonWatcher(s *Service, rdb *redis.Client, interval time.Duration) *AbandonWatcher`. `interval ≤ 0` nghĩa là 1 giây.
  - `(*AbandonWatcher).Tick(ctx) error`:
    - liệt kê mọi ván `active` (`id`, `white_id`, `black_id`, `ply`), rồi gọi `OnlineMany` cho tất cả người chơi;
    - với mỗi người chơi, dùng khoá Redis `game:offline:{gameID}:{white|black}`, giá trị là thời điểm bắt đầu offline (unix ms, theo đồng hồ của service), TTL 24 giờ;
    - **người chơi offline:** `SET NX`. Nếu đặt được thì publish `OpponentPresence{game_id, color, online: false}`. Nếu khoá đã có, `ply ≥ 2` và `now − since ≥ DisconnectTimeout` thì xử thua;
    - **người chơi online:** `DEL`. Nếu xoá được 1 khoá thì publish `OpponentPresence{…, online: true}`;
    - **xử thua:** chạy transaction, khoá ván và kiểm tra vẫn `active`. Nếu cả hai cùng quá hạn thì bên đang tới lượt thua. Kết quả là `lossOutcome(loser, CanMate(winner), "abandon")`. Sau khi commit thì `announceEnd` rồi xoá cả hai khoá offline.
  - `(*AbandonWatcher).Run(ctx) error`.
  - `App.Abandon *game.AbandonWatcher`, được đăng ký vào danh sách worker của `App`.

- [ ] **Step 1: Viết test hỏng** trong `abandon_test.go` (workers tắt, gọi `Tick` trực tiếp):
  - `TestAbandonForfeit`:
    - ván 600+0 đã đến ply 2, cả hai mở WebSocket;
    - trắng đóng WebSocket, `Tick`: đen nhận `OpponentPresence{color: WHITE, online: false}`;
    - đồng hồ giả tiến 59 giây, `Tick`: ván vẫn `ACTIVE`;
    - tiến thêm 1 giây, `Tick`: ván `FINISHED`, `BLACK_WINS`, `ABANDON`.
  - `TestReconnectCancelsForfeit`: trắng đóng WebSocket rồi `Tick`, tiến 30 giây, trắng dial lại rồi `Tick`. Đen nhận `OpponentPresence{online: true}`. Tiến thêm 40 giây rồi `Tick`: ván vẫn `ACTIVE`.
  - `TestSecondTabCloseKeepsOnline`: trắng mở 2 WebSocket, đóng 1 rồi `Tick`. Đen không nhận `OpponentPresence` nào trong 500 ms.
  - `TestBothOfflineSideToMoveLoses`: ở ply 2 (trắng tới lượt), cả hai đóng WebSocket, `Tick`, tiến 61 giây, `Tick`. Kết quả `BLACK_WINS` với termination `ABANDON`.
  - `TestNoForfeitBeforeSecondPly`: ván ở ply 0, trắng chưa từng kết nối. Tiến 61 giây rồi chỉ gọi `AbandonWatcher.Tick`. Ván vẫn `ACTIVE` (việc huỷ là của sweeper).
  - `TestPresenceEventsOnce`: 2 `AbandonWatcher` cùng `Tick` song song sau khi trắng rời đi. Đen nhận đúng 1 `OpponentPresence{online: false}`.
- [ ] **Step 2:** Chạy `go test ./internal/game/ -run 'Abandon|Reconnect|SecondTab|BothOffline|NoForfeit|PresenceEvents' -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3:** Cài đặt và đăng ký trong `app.New`.
- [ ] **Step 4:** Chạy `go test ./... -count=1 -race`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(game): xử thua khi mất kết nối, phát OpponentPresence`.

---

### Task 13: Smoke test trên stack dev và cập nhật tài liệu

**Files:**
- Modify:
  - `backend-go/internal/smoke/smoke_test.go`;
  - `docs/superpowers/plans/2026-11-26-phase-1-followups.md`: đánh dấu 4 mục đã xử lý và ghi commit;
  - `docs/superpowers/plans/2026-11-26-scaffold-contract.md`: sửa dòng còn liệt kê goose là go tool;
  - `docs/superpowers/plans/2026-11-26-monarch-go-platform-roadmap.md`: ghi giai đoạn 2 đã xong.
- Create: `docs/superpowers/plans/2026-11-27-phase-2-followups.md`, chỉ khi review còn để lại việc tồn đọng.

**Interfaces:**
- Consumes: toàn bộ API của giai đoạn 2, gọi qua HTTP thật tới stack dev (`-base`, `-mailpit`).

- [ ] **Step 1: Thêm `TestSmokeFullGame`** vào `smoke_test.go`, giữ build tag `smoke`:
  - đăng ký và xác minh 2 tài khoản qua Mailpit;
  - A tạo phòng 180+0 rated, B vào bằng mã;
  - cả hai mở WebSocket thật;
  - đi fool's mate;
  - kiểm tra: B nhận `GameEnded` với `BLACK_WINS`; `GetMe` của B có `points == 10` và blitz 1220; A có blitz 1180;
  - B mua vật phẩm rẻ nhất mà mình đủ điểm, nếu có: số dư giảm đúng giá.
- [ ] **Step 2:** Chạy `make dev-down; make dev` (nền), rồi `make smoke`. Kỳ vọng PASS cả smoke cũ lẫn smoke mới.
- [ ] **Step 3:** Chạy `make test` và `cd backend-go && go test ./... -race -count=1`, cả hai với Docker. Kỳ vọng PASS. Chạy `make gen && git diff --exit-code`. Kỳ vọng sạch.
- [ ] **Step 4:** Cập nhật các tài liệu đã liệt kê ở trên.
- [ ] **Step 5: Commit** `test(smoke): ván trọn vẹn trên stack dev; docs: chốt giai đoạn 2`.
