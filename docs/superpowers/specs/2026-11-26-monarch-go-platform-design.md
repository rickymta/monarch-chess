# Monarch Chess: nền tảng Go + PostgreSQL

- **Ngày:** 2026-11-26
- **Branch:** `feature/quandh/monarch_go_platform` (tách từ `develop` @ `49e7c4f`)
- **Trạng thái:** chờ duyệt

## 1. Mục đích và lý do

Monarch hiện là game cờ vua 3D tiếng Việt chạy trên hosting tĩnh và Worker của OpenAI. Bản online dùng SQLite (D1) và đăng nhập bằng ChatGPT. Mục tiêu bây giờ là đưa Monarch thành **sản phẩm public cho nhiều người chơi thật**, tự host được:

- Backend viết bằng **Go**, dữ liệu lưu trong **PostgreSQL**.
- **Chiều dữ liệu cố định:** client chỉ gửi lên bằng HTTP hoặc gRPC, còn server chỉ đẩy về qua **WebSocket**.
- Có **trang admin quản trị toàn diện**.
- Chạy được toàn bộ bằng **Docker**, cho cả môi trường dev lẫn production.

Khi viết lại, nâng lối chơi online lên mức một trang cờ public cần có (mức B đã chốt): đồng hồ, ghép trận theo Elo, bảng xếp hạng, xem ván đang diễn ra, tự xử thua khi mất kết nối.

## 2. Hiện trạng (nhánh `develop` = `monarch_online`)

| Phần | Hiện tại |
|---|---|
| Client | HTML/CSS/JS thuần, ES modules, Three.js r187 tự host, chess.js (BSD-2) |
| Chế độ chơi | Online (phòng mời bằng mã 12 ký tự), đấu với máy (minimax 2 nước, chạy trong Web Worker `computer.js`), 2 người cùng máy |
| Hiển thị | Bàn 3D (Three.js) và 2D (DOM), xoay bàn, 5 bộ quân (`classic`, `spires`, `guard`, `regalia`, `emerald`) có model 3D và ảnh portrait `.webp`, 3 mặt bàn (`royal`, `forest`, `midnight`) |
| Kinh tế | Thắng 1 ván online được 10 điểm. Số dư = số ván thắng × 10 − tổng tiền đã mua. Mỗi vật phẩm chỉ mua một lần. Danh mục hard-code trong `catalog.js` |
| Backend | Worker JS (`backend/worker.js`, `backend/api.js`), D1/SQLite qua Drizzle, 2 bảng `games` và `purchases` |
| Đồng bộ | Client poll `GET /api/games/:id` mỗi 1,8 giây |
| Danh tính | Header `oai-authenticated-user-id` do hosting OpenAI gắn vào |
| Hạn chế | Không đồng hồ, không xếp hạng, không ghép trận, không admin |

## 3. Mục tiêu, ngoài phạm vi, điều cấm

### Mục tiêu
1. Giữ đủ trải nghiệm hiện có: bàn 3D/2D, xoay bàn, đấu với máy, 2 người cùng máy, bộ quân và mặt bàn, điểm thưởng, cửa hàng, lịch sử ván, giao diện tiếng Việt phong cách cung đình.
2. Có tài khoản riêng: email + mật khẩu, kèm đăng nhập Google.
3. Lối chơi online mức B:
   - phòng riêng mời bằng mã hoặc link;
   - ghép trận tự động theo Elo;
   - đồng hồ cho bullet, blitz, rapid; hết giờ là thua;
   - Elo riêng cho từng thể thức, có bảng xếp hạng;
   - xem ván đang diễn ra;
   - tự xử thua khi mất kết nối quá lâu;
   - xin hòa, đầu hàng, huỷ ván khi chưa đi.
4. Server là nguồn sự thật duy nhất: mọi nước đi, đồng hồ, kết quả, Elo, điểm đều do server tính.
5. Trang admin quản trị toàn diện (mục 9).
6. Có đủ Docker: `compose` cho dev (hot reload) và cho production (một VPS, HTTPS tự động).
7. Chạy được nhiều instance API cùng lúc phía sau proxy mà không mất sự kiện.

### Ngoài phạm vi (để làm sau)
- Giải đấu, chat, kết bạn, tin nhắn riêng.
- Phát hiện gian lận bằng engine. Giai đoạn này chỉ có báo cáo người chơi và kiểm duyệt thủ công.
- App mobile native. Web phải responsive và dùng tốt trên điện thoại.
- Thanh toán bằng tiền thật. Điểm chỉ kiếm được bằng cách chơi.
- Đa ngôn ngữ. Chỉ có tiếng Việt, nhưng code để sẵn khoá i18n.
- Chuyển dữ liệu từ D1 cũ sang (lý do ở mục 12).
- Rematch, phân tích ván bằng engine, bộ quân tải lên từ admin.

### Điều cấm (dù chạy được vẫn tính là thất bại)
- Client tự quyết kết quả hoặc đồng hồ, hay server tin dữ liệu bàn cờ do client gửi lên.
- Client gửi lệnh nghiệp vụ qua WebSocket. WebSocket chỉ để server đẩy về.
- Mất nước đi hoặc đếm giờ sai khi người chơi reconnect hay đổi instance.
- Trang admin thao tác mà không để lại audit log.
- Mất bàn 3D, mất phong cách thẩm mỹ hiện tại, hoặc trải nghiệm chơi với máy kém đi.

## 4. Ràng buộc

- Backend Go, database PostgreSQL, triển khai bằng Docker.
- Client → server: HTTP hoặc gRPC. Server → client: WebSocket.
- Sản phẩm public: phải tính đến bảo mật, lạm dụng (farm điểm, spam tài khoản) và tải.
- Remote `origin` hiện là git của OpenAI hosting. Không giả định có GitHub Actions.

## 5. Các hướng đã cân nhắc

| Hướng | Mô tả | Được | Mất |
|---|---|---|---|
| **1. Một service Go chia module + Connect-RPC** *(đã chọn)* | Một bản mô tả protobuf sinh ra API phục vụ cả gRPC, gRPC-Web và JSON qua HTTP. Redis lo ghép trận và phát sự kiện giữa các instance. Frontend React + TS | Đúng yêu cầu HTTP/gRPC, trình duyệt gọi trực tiếp, client TypeScript sinh tự động nên luôn khớp server, chỉ một service để vận hành, sau này tách microservice được | Phải học protobuf và công cụ `buf` |
| 2. Go + REST/OpenAPI | Cùng cấu trúc, nhưng API là REST | Dễ debug bằng curl, quen thuộc | Không có gRPC như bạn đã nêu |
| 3. Microservices | Mỗi module là một service, nói chuyện qua gRPC nội bộ và NATS | Mở rộng độc lập từng phần | Vận hành, deploy, debug phức tạp, quá tay cho giai đoạn đầu |

Bạn đã chọn **hướng 1**.

## 6. Kiến trúc tổng thể

```
Trình duyệt (web / admin)                 Client gRPC native (tuỳ chọn)
   │  Connect (HTTP/1.1+JSON hoặc proto)       │  gRPC (HTTP/2)
   │  WebSocket /ws (chỉ server → client)      │
   ▼                                           ▼
┌──────────────────── Caddy (TLS, static SPA, reverse proxy, h2c) ────────────────────┐
└───────────────┬──────────────────────────────────────────────────────┬─────────────┘
                ▼                                                      ▼
        api (Go) × N instance  ◀──── Redis pub/sub, hàng đợi, presence, rate limit ────▶
                │
                ▼
           PostgreSQL (nguồn sự thật)
```

- **Một binary Go** `api` phục vụ Connect/gRPC (h2c), WebSocket `/ws`, `/healthz`, `/readyz`, và `/metrics` (chỉ mở trong mạng nội bộ).
- Trong cùng binary có các **worker nền**: ghép trận, quét hết giờ và bỏ ván, cập nhật thống kê. Mỗi worker dùng khoá leader trên Redis (hoặc `pg_advisory_lock`) để chỉ một instance chạy tại một thời điểm.
- **PostgreSQL** giữ toàn bộ dữ liệu bền vững. **Redis** chỉ giữ dữ liệu tạm (hàng đợi, presence, pub/sub, rate limit, cache). Mất Redis không được làm mất dữ liệu ván.

## 7. Cấu trúc repo (monorepo)

```
proto/monarch/v1/*.proto        # Hợp đồng API và sự kiện WebSocket
buf.yaml, buf.gen.yaml          # Sinh code Go và TypeScript
backend-go/                     # Go module (đổi thành backend/ ở bước chuyển đổi cuối)
  cmd/api/                      # main: server + worker nền
  cmd/migrate/                  # chạy migration (dùng cho container migrate)
  internal/
    config/  platform/{db,redis,log,metrics}/
    auth/  account/  game/  clock/  matchmaking/  rating/
    shop/  points/  leaderboard/  report/  realtime/  admin/  settings/
  db/migrations/                # SQL migration (goose)
  db/queries/                   # SQL cho sqlc
frontend/                       # pnpm workspace
  apps/web/                     # app người chơi
  apps/admin/                   # app quản trị
  packages/api/                 # client Connect-ES sinh từ proto
  packages/chess-ui/            # bàn 3D/2D, bộ quân, mặt bàn, assets (port từ dist/)
  packages/ui/                  # component dùng chung, theme cung đình
deploy/
  docker/{api,proxy}.Dockerfile
  compose.yaml                  # production
  compose.dev.yaml              # dev
  Caddyfile
  .env.example
Makefile                        # make dev, make gen, make test, make migrate…
```

**Chạy song song (đã chốt):** site cũ trên OpenAI hosting vẫn chạy trong suốt quá trình xây bản mới. Code cũ (`backend/` JS, `dist/`, `drizzle/`, `scripts/`, `package.json`, `.openai/`) **được giữ nguyên trong lúc phát triển**. Code mới nằm ở các thư mục mới (`proto/`, `backend-go/` khi còn trùng tên, `frontend/`, `deploy/`). Assets được **sao chép** sang `packages/chess-ui`, không di chuyển.

Chỉ ở **bước cuối cùng**, khi site mới đã chạy ổn trên VPS, mới thực hiện các việc sau trong một commit riêng:
1. xoá code cũ;
2. đổi `backend-go/` thành `backend/`;
3. bỏ `.openai/hosting.json`.

Trong suốt thời gian phát triển, không merge branch này vào `main` và không push lên `origin` (để tránh vô tình deploy đè lên site cũ).

## 8. Backend

### 8.1 Thư viện chính
- Go bản stable mới nhất. `connectrpc.com/connect`, `golang.org/x/net/http2/h2c`.
- `jackc/pgx/v5` + **sqlc**, migration bằng **goose**.
- `redis/go-redis/v9`, `coder/websocket`.
- Kiểm tra luật cờ phía server bằng thư viện Go được bảo trì tích cực (ví dụ `corentings/chess`, bản fork còn bảo trì của `notnil/chess`). Builder chọn và viết bộ test luật đặc biệt: phong cấp, nhập thành, bắt tốt qua đường, hòa do lặp 3 lần, luật 50 nước, không đủ quân.
- `protovalidate` để kiểm tra input, `log/slog` (JSON), Prometheus client, argon2id (`golang.org/x/crypto`), `coreos/go-oidc` cho Google.

### 8.2 Các service trong proto
| Service | RPC chính |
|---|---|
| `AuthService` | Register, Login, Logout, VerifyEmail, RequestPasswordReset, ResetPassword, StartGoogleLogin / CompleteGoogleLogin, ListSessions, RevokeSession |
| `AccountService` | GetMe, UpdateProfile (tên hiển thị, avatar có sẵn), SetLoadout (bộ quân, mặt bàn), GetPublicProfile |
| `GameService` | CreateRoom, JoinRoom, GetGame, MakeMove, Resign, OfferDraw, RespondDraw, Abort, ListMyGames, ListLiveGames, WatchGame / UnwatchGame |
| `MatchmakingService` | JoinQueue(time_control, rated), LeaveQueue, GetQueueStatus |
| `LeaderboardService` | GetLeaderboard(category, page) |
| `ShopService` | ListCatalog, Buy, GetPointHistory |
| `ReportService` | ReportPlayer(user, game, reason) |
| `RealtimeService` | IssueTicket (vé ngắn hạn để mở WebSocket) |
| `Admin*Service` | xem mục 9 |

### 8.3 Xác thực và phiên
- **Email + mật khẩu:** băm bằng argon2id, có xác minh email (không bắt buộc để chơi ván rated), có quên mật khẩu. Email gửi qua SMTP; dev dùng Mailpit.
- **Google:** OIDC. Nếu email Google trùng tài khoản đã xác minh thì liên kết vào tài khoản đó.
- **Phiên:** token ngẫu nhiên (lưu bản băm trong bảng `sessions`), đặt trong cookie `HttpOnly; Secure; SameSite=Lax`. Client gRPC native gửi cùng token qua `Authorization: Bearer`.
- **Chống CSRF:** kiểm tra `Origin` cho mọi request có cookie, cộng với việc Connect bắt buộc content-type riêng.
- **Vai trò:** `player`, `moderator`, `admin`. Phân quyền chi tiết ở mục 9.
- Tài khoản bị khoá thì mọi RPC trả `PERMISSION_DENIED` kèm lý do và thời hạn. Đồng thời huỷ mọi phiên và đóng WebSocket.

### 8.4 Realtime (WebSocket)
- **Mở kết nối:** client gọi `RealtimeService.IssueTicket` để lấy vé (dùng 1 lần, hạn 30 giây), rồi mở `wss://…/ws?ticket=…`. Server kiểm tra vé và `Origin`.
- **Chỉ một chiều:** server đẩy về; mọi khung client gửi lên đều bị bỏ qua, trừ ping/pong của giao thức. Nếu client gửi dữ liệu nghiệp vụ, server đóng kết nối với mã 1008.
- **Ngay sau khi kết nối,** server gửi `hello{connection_id, server_time}`. Client dùng `server_time` để bù lệch đồng hồ khi hiển thị.
- **Chủ đề (topic):**
  - `user:{id}`: tự đăng ký, gồm ghép trận thành công, điểm thay đổi, bị khoá, thông báo riêng;
  - `game:{id}`: người chơi trong ván được tự đăng ký; khán giả đăng ký qua RPC `WatchGame(game_id, connection_id)`;
  - `system`: thông báo toàn hệ thống, bảo trì;
  - `admin`: số liệu live cho dashboard, chỉ role admin/moderator.
- **Định dạng:** mỗi sự kiện là message protobuf `ServerEvent { topic, seq, oneof payload }`, gửi dạng proto-JSON để dễ debug. Các loại sự kiện:
  - ván đấu: `GameStarted`, `MoveMade` (kèm đồng hồ hai bên và `server_time`), `DrawOffered`, `DrawDeclined`, `GameEnded`, `OpponentPresence`;
  - ghép trận và tài khoản: `MatchFound`, `QueueStatus`, `PointsChanged`, `AccountBanned`;
  - hệ thống và admin: `Announcement`, `AdminStats`.
- **Nhiều instance:** mỗi instance có một hub kết nối riêng và subscribe các kênh Redis tương ứng. Khi `WatchGame` rơi vào instance khác với instance đang giữ WebSocket, lệnh được chuyển qua kênh điều khiển trên Redis.
- **Reconnect:** `seq` tăng theo từng ván. Nếu client thấy hụt `seq` hoặc vừa reconnect, nó gọi `GetGame` để lấy snapshot (FEN, danh sách nước, đồng hồ, `version`). Không phát lại sự kiện từ Redis.
- **Presence:** WebSocket còn sống thì instance làm mới khoá presence trên Redis (TTL khoảng 15 giây). Mất presence thì phát `OpponentPresence(offline)` cho ván đang chơi.

### 8.5 Ván đấu và đồng hồ
- **Nguồn sự thật:** bảng `games`. `MakeMove` chạy trong transaction:
  1. `SELECT … FOR UPDATE`;
  2. kiểm tra lượt, `expected_ply` và luật cờ;
  3. tính đồng hồ;
  4. ghi `game_moves`;
  5. cập nhật `games`;
  6. sau khi commit thì publish `MoveMade`.
- **Đồng hồ do server tính:** `remaining = remaining_before − (now − turn_started_at) + increment`. Nếu `remaining ≤ 0` thì nước đi bị từ chối và ván kết thúc do hết giờ. Lưu `white_ms`, `black_ms`, `turn_started_at` và `deadline_at` (thời điểm người đang tới lượt sẽ hết giờ).
- **Worker quét hết giờ:** khoảng mỗi 250 ms chọn các ván `active AND deadline_at <= now()` bằng `FOR UPDATE SKIP LOCKED`, rồi kết thúc từng ván. Nếu bên thắng không còn đủ quân để chiếu hết thì xử hòa (luật FIDE).
- **Thể thức mặc định** (admin chỉnh được):
  - Bullet 1+0, 2+1;
  - Blitz 3+0, 3+2, 5+0, 5+3;
  - Rapid 10+0, 10+5, 15+10.
  - Phòng riêng còn có thêm lựa chọn "không giới hạn". Ván không giới hạn luôn là casual.
- **Mở đầu:** mỗi bên có 30 giây (chỉnh được) để đi nước đầu tiên. Quá hạn thì ván bị **huỷ** (aborted): không tính Elo, không cộng điểm. Đồng hồ chỉ bắt đầu chạy sau nước thứ hai.
- **Huỷ ván:** người chơi chỉ được huỷ khi mình chưa đi nước nào.
- **Xin hòa:** mỗi bên tối đa 1 lời mời đang chờ. Lời mời tự hết hạn khi đối phương đi một nước.
- **Mất kết nối:** nếu người đang chơi mất presence quá **60 giây** (chỉnh được) thì tự xử thua. Riêng trường hợp đối thủ không đủ quân để chiếu hết thì xử hòa. Đồng hồ vẫn chạy trong lúc mất kết nối, nên ván nào hết giờ trước thì xử theo hết giờ.
- **Kết thúc ván:** ghi `result` (`1-0`, `0-1`, `½-½`) và `termination` (`checkmate`, `resign`, `timeout`, `abandon`, `stalemate`, `repetition`, `fifty_moves`, `insufficient`, `agreement`, `aborted`, `annulled`). Trong cùng transaction: cập nhật Elo và cộng điểm. Sau commit thì phát `GameEnded`.
- **Đấu với máy và 2 người cùng máy** vẫn chạy hoàn toàn ở client như hiện nay (AI trong Web Worker), không cần đăng nhập, không ghi lên server, không được điểm.

### 8.6 Ghép trận
- Mỗi pool tương ứng một cặp (thể thức, rated/casual), lưu bằng Redis sorted set với điểm là Elo của thể thức đó.
- Worker ghép chạy khoảng mỗi 500 ms:
  - ban đầu chỉ ghép trong khoảng Elo ±100;
  - cứ mỗi 5 giây chờ thì nới thêm ±50;
  - sau 30 giây thì ghép với bất kỳ ai trong pool.
- Không ghép lại ngay với đúng đối thủ vừa gặp trong 2 phút. Chọn màu ngẫu nhiên, có cân bằng theo lịch sử gần nhất.
- Mỗi người chỉ được ở 1 hàng đợi và có tối đa 1 ván online đang diễn ra. Không cần xác minh email để vào hàng đợi rated.
- Ghép xong: tạo ván trong Postgres, xoá hai người khỏi pool, rồi gửi `MatchFound` tới `user:{id}` của cả hai.

### 8.7 Elo
- Mỗi thể thức một Elo riêng (bullet, blitz, rapid), khởi điểm 1200.
- Hệ số K: 40 khi chưa đủ 30 ván, 20 cho đến khi đạt 2400, 10 từ 2400 trở lên.
- Ván rated bị huỷ hoặc annul thì không tính. Annul một ván đã tính thì hoàn lại đúng phần thay đổi đã ghi trong `rating_changes`.
- Ngoại lệ: nếu admin đã reset Elo thể thức của ván sau khi ván kết thúc (`ratings.reset_at > games.ended_at`), annul không hoàn Elo cho người đó. Audit annul ghi người đó vào `rating_not_reverted` *(chủ dự án chốt 2026-11-27)*.
- Bảng xếp hạng: top 100 mỗi thể thức, chỉ tính người có ≥ 10 ván và hoạt động trong 30 ngày gần nhất, cache trên Redis 60 giây. Tài khoản đã xoá không hiện.

### 8.8 Điểm và cửa hàng
- **Sổ điểm append-only:** bảng `point_transactions` gồm `user, delta, reason, ref, created_by, created_at`. Số dư được cache trên `users.points` và cập nhật trong cùng transaction.
- **Kiếm điểm:** thắng ván **online với người thật** được 10 điểm (admin chỉnh được). Ván với máy không tính. Mặc định cả ván casual lẫn rated đều được điểm, giống hiện tại.
- **Chống farm:** giới hạn số điểm từ ván thắng mỗi ngày (mặc định 100, chỉnh được). Ván kết thúc dưới 10 nước theo kiểu đầu hàng hoặc bỏ ván thì không được điểm. Điểm của ván đã bị annul không tính vào giới hạn này, cũng không tính vào biểu đồ "điểm phát ra" của admin *(chủ dự án chốt 2026-11-27)*.
- **Danh mục chuyển vào DB** (`catalog_items`) và seed sẵn 8 vật phẩm hiện có. Admin sửa được tên, giá, bật/tắt, thứ tự. Thêm bộ quân mới vẫn cần code và deploy, vì model 3D nằm trong `chess-ui`.
- **Mua hàng:** transaction khoá dòng của user, kiểm tra số dư, ghi `purchases` và một `point_transactions` âm. Mỗi vật phẩm chỉ mua một lần.

### 8.9 Bảo mật và chống lạm dụng
- Rate limit dùng token bucket trên Redis, theo IP và theo user. Đăng ký, đăng nhập, quên mật khẩu bị giới hạn chặt hơn.
- Tuỳ chọn bật Cloudflare Turnstile cho trang đăng ký (cờ cấu hình, mặc định tắt).
- Kiểm tra mọi input bằng protovalidate. Server không bao giờ nhận FEN từ client.
- Caddy thêm các header bảo mật: CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`.
- Secrets truyền qua biến môi trường. `.env.example` không chứa giá trị thật.

### 8.10 Dữ liệu (PostgreSQL)
Các bảng chính:

- **Tài khoản:** `users` (email, password_hash, display_name, role, points, loadout, email_verified_at, banned_until, ban_reason, created_at, deleted_at), `auth_identities` (Google), `sessions`, `email_tokens`.
- **Ván đấu:** `games` (id, code, white_id, black_id, time_control, rated, status, result, termination, fen, white_ms, black_ms, turn_started_at, deadline_at, version, timestamps), `game_moves` (game_id, ply, uci, san, clock_ms, created_at).
- **Elo:** `ratings` (user, category, rating, games, updated_at), `rating_changes`.
- **Kinh tế:** `catalog_items`, `purchases`, `point_transactions`.
- **Kiểm duyệt và quản trị:** `reports`, `bans` (lịch sử khoá), `admin_audit_log`, `settings` (key + jsonb).

Mọi thời điểm lưu bằng `timestamptz` (UTC). ID dùng UUIDv7. Mã phòng là chuỗi ngắn riêng, dễ đọc.

## 9. Trang admin

Một SPA riêng (`apps/admin`), phục vụ tại `/admin`, gọi các `Admin*Service` qua Connect và nhận số liệu live qua topic `admin` của WebSocket. Mọi thao tác ghi đều tạo một dòng trong `admin_audit_log` (ai làm, làm gì, đối tượng nào, giá trị trước/sau, lý do, IP).

| Khu vực | Chức năng | Moderator | Admin |
|---|---|---|---|
| Dashboard | Người đang online, ván đang chơi, độ dài hàng đợi; biểu đồ đăng ký, ván/ngày, điểm phát ra và tiêu đi | ✓ | ✓ |
| Người dùng | Tìm, lọc, xem hồ sơ (Elo, ván, điểm, giao dịch, phiên, lịch sử đăng nhập, báo cáo) | ✓ | ✓ |
| | Khoá tạm hoặc vĩnh viễn (bắt buộc ghi lý do), mở khoá, đăng xuất mọi phiên | ✓ | ✓ |
| | Cộng/trừ điểm, reset Elo, xác minh email thủ công, đổi vai trò, xoá mềm và khôi phục tài khoản | | ✓ |
| Ván đấu | Danh sách, bộ lọc, xem lại nước đi, xuất PGN, theo dõi ván live | ✓ | ✓ |
| | Huỷ ván đang chơi, annul ván đã xong (hoàn Elo và điểm) | ✓ | ✓ |
| Báo cáo | Hàng đợi báo cáo; đánh dấu đã xử lý hoặc bỏ qua; mở nhanh ván liên quan | ✓ | ✓ |
| Cửa hàng | Sửa tên, giá, bật/tắt, thứ tự vật phẩm; thống kê doanh số theo điểm | | ✓ |
| Cài đặt | Danh sách thể thức, điểm khi thắng, giới hạn điểm/ngày, thời gian mất kết nối, thời gian đi nước đầu, tham số ghép trận, chế độ bảo trì, banner thông báo | | ✓ |
| Audit log | Xem và lọc toàn bộ thao tác admin | | ✓ |

**Chế độ bảo trì:** chặn tạo ván mới và vào hàng đợi, các ván đang chơi vẫn tiếp tục. Khi bật, thông báo được phát qua topic `system`.

**Xoá tài khoản** *(chủ dự án chốt 2026-11-27)*: chỉ xoá mềm (`users.deleted_at`), vì FK tới `users` và audit log append-only không cho xoá cứng. RPC `DeleteUser`/`RestoreUser` bắt buộc lý do, ghi audit `user.delete`/`user.restore`, theo quy tắc như khoá (không với chính mình, chỉ với vai trò thấp hơn).

- Khi xoá: thu hồi mọi phiên, đóng WebSocket, gỡ khỏi hàng đợi. Ván đang chơi không bị huỷ.
- Tài khoản đã xoá không đăng nhập được (trả như sai thông tin), quên mật khẩu không gửi mail (im lặng), realtime coi như bị khoá.
- Phía người chơi: ẩn khỏi bảng xếp hạng, hồ sơ công khai trả `NotFound`, báo cáo coi như người không tồn tại. Trong ván cũ, tên hiện "Tài khoản đã xoá", avatar `pawn`, id giữ nguyên.
- Admin vẫn tìm và xem được (bộ lọc `deleted_only`). Khôi phục không mở lại phiên cũ.
- Người chơi tự xoá tài khoản chưa làm.

**`RetryOutbox`** (outbox tiến trình): chỉ áp cho dòng đã lỗi. Dòng chưa lỗi trả `FailedPrecondition`, không đổi dòng, không ghi audit.

Admin được thao tác trên tài khoản của chính mình với cộng/trừ điểm, reset Elo, xác minh email (vẫn ghi audit). Quy tắc "không với chính mình" chỉ áp cho khoá, mở khoá, đăng xuất mọi phiên, đổi vai trò, xoá và khôi phục.

Admin đầu tiên được tạo bằng lệnh `api admin create --email …` chạy trong container, hoặc bằng biến môi trường `BOOTSTRAP_ADMIN_EMAIL` ở lần khởi động đầu.

## 10. Frontend

- **React + TypeScript + Vite**, pnpm workspace. Router: TanStack Router. Dữ liệu server: TanStack Query, kèm `@connectrpc/connect-query`.
- **`packages/chess-ui`** là bản port sang TypeScript của `board.js`, `pieces.js`, `sets/*.js`, `portraits.js`, `themes.css` và các ảnh `.webp`, đóng gói thành component React (`<Board3D>`, `<Board2D>`). Three.js dùng trực tiếp, không cần react-three-fiber, để giữ nguyên hình ảnh hiện tại. Giao diện phải giống bản cũ.
- **chess.js** giữ lại ở client để tô ô đi hợp lệ, hiển thị SAN, chạy AI. Server vẫn kiểm tra lại mọi nước đi.
- **`apps/web`** gồm các trang:
  - sảnh: chọn thể thức, vào hàng đợi, tạo hoặc vào phòng riêng;
  - ván đấu: bàn cờ, đồng hồ, biên bản, xin hòa, đầu hàng;
  - xem ván live;
  - bảng xếp hạng, hồ sơ, lịch sử ván, cửa hàng và bộ sưu tập;
  - đăng nhập, đăng ký;
  - đấu với máy, 2 người cùng máy.
- **Đồng hồ phía client** chỉ để hiển thị: đếm lùi từ số liệu trong `MoveMade` kèm `server_time` đã bù lệch. Khi lệch với server thì giá trị của server luôn thắng.
- **`apps/admin`** dùng bộ component dạng bảng/form (shadcn/ui + TanStack Table) và biểu đồ (Recharts), cùng theme tối với web.
- Giao diện responsive, dùng tốt trên điện thoại. Bàn 2D có ARIA như hiện tại.

## 11. Docker và vận hành

### Production (`deploy/compose.yaml`, một VPS)

| Service | Image | Ghi chú |
|---|---|---|
| `proxy` | Caddy kèm bản build của `web` và `admin` (multi-stage) | TLS tự động; `/` → web, `/admin` → admin, `/ws` và các đường dẫn Connect `/monarch.*` → api (h2c) |
| `api` | Go multi-stage → distroless, chạy user không phải root | `deploy.replicas` chỉnh được; healthcheck `/readyz` |
| `migrate` | cùng image `api`, lệnh `migrate up` | chạy xong thì thoát; `api` chờ nó hoàn tất |
| `postgres` | `postgres:17-alpine` | volume bền vững; tài liệu hoá cách backup bằng `pg_dump` hằng ngày |
| `redis` | `redis:7-alpine` | bật AOF nhưng không bắt buộc bền vững |

### Dev (`deploy/compose.dev.yaml`)
- postgres, redis, mailpit;
- `api` chạy bằng `air` để hot reload;
- Vite dev server cho `web` (cổng 5173) và `admin` (cổng 5174), proxy sang api.

`make dev` khởi động toàn bộ, `make gen` sinh lại code từ proto và sqlc.

### Quan sát
Log JSON bằng slog; `/metrics` cho Prometheus (số kết nối WebSocket, ván đang chơi, độ dài hàng đợi, độ trễ RPC); `/healthz` và `/readyz`. Grafana/Prometheus nằm ngoài compose mặc định.

### Kiểm thử
- Go: unit test (luật cờ, đồng hồ, Elo, ghép trận) và integration test với testcontainers (Postgres, Redis).
- Frontend: Vitest.
- Playwright e2e cho các luồng chính: đăng ký, ghép trận hai trình duyệt, đi đến chiếu hết, hết giờ, mua vật phẩm, admin khoá người chơi.
- Mục tiêu tải ban đầu: 1 instance api chịu được **2.000 WebSocket đồng thời và 500 ván đang chơi**. Có script k6 để kiểm.

## 12. Các quyết định do mình tự chốt (bạn kiểm tra giúp)

1. **Không chuyển dữ liệu từ D1 cũ.** Người chơi cũ được định danh bằng ID của ChatGPT, không ánh xạ được sang tài khoản mới, nên hệ thống mới bắt đầu sạch. Site cũ chạy song song cho đến khi site mới sẵn sàng (đã chốt với bạn).
2. **Hạ tầng mặc định** (bạn chưa nêu cụ thể):
   - build và chạy bằng `docker compose` ngay trên một VPS, không dùng registry;
   - test chạy thủ công qua `make test` và `make e2e`, chưa làm CI;
   - repo vẫn để ở chỗ hiện tại cho tới bước chuyển đổi cuối.

   Tên miền và VPS truyền qua `.env`.
3. Admin chạy ở đường dẫn `/admin` trên cùng domain, không tách subdomain.
4. Dùng Elo (theo đúng yêu cầu) chứ không dùng Glicko-2.
5. Ván casual vẫn được cộng điểm như hiện tại, có giới hạn mỗi ngày để chống farm.
6. Mất kết nối 60 giây thì tự xử thua; mỗi bên có 30 giây để đi nước đầu; cả hai giá trị admin chỉnh được.
7. React thay cho JS thuần ở frontend. Three.js vẫn dùng trực tiếp để giữ đúng hình ảnh hiện tại.
8. Giao diện chỉ có tiếng Việt, nhưng code để sẵn khoá i18n.
9. Sau khi reconnect, snapshot từ `GetMe` và `GetGame` mang đủ trạng thái hiện tại: ván đang chơi, trạng thái hàng đợi, lời mời hòa đang chờ.
10. Giới hạn điểm mỗi ngày reset theo giờ Việt Nam (UTC+7).
11. Annul một ván mà người thắng đã tiêu số điểm được cộng thì số dư được phép âm.
12. Lặp lại thế cờ 3 lần và luật 50 nước được tự động xử hòa, không cần người chơi yêu cầu.
13. Khách chưa đăng nhập được xem ván live và bảng xếp hạng.
14. Trong ván online, mỗi bên hiện bộ quân của chính mình như hiện tại. Lựa chọn của mỗi bên được lưu vào ván lúc bắt đầu. Mặt bàn lấy theo người tạo phòng; với ván ghép tự động thì lấy theo bên trắng.

## 12b. Thứ tự triển khai (chủ dự án chốt sau khi duyệt)

Làm backend trước, rồi admin, rồi hạ tầng; **frontend người chơi làm cuối cùng**. Bộ giao diện quân cờ đang được làm lại ở chỗ khác, nên chưa port `chess-ui` và chưa sao chép assets cho đến giai đoạn frontend. Lộ trình chi tiết ở `docs/superpowers/plans/2026-11-26-monarch-go-platform-roadmap.md`.

## 13. Để lại cho builder

- Chọn thư viện luật cờ Go cụ thể, kèm bộ test luật đặc biệt.
- Bố cục chi tiết từng màn hình, miễn giữ phong cách cung đình hiện tại.
- Tên chính xác của từng message và field trong proto.
- Chi tiết cách tách bảng và index, miễn đúng các ràng buộc ở mục 8.10.
- Chia các bước triển khai và thứ tự làm.
