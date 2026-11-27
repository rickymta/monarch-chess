# Nối app người chơi vào API giai đoạn 3. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thay ba ô "Sắp có" ở sảnh bằng tính năng thật: ghép trận, xem ván live (cả khách), bảng xếp hạng. Thêm báo cáo người chơi, banner/bảo trì. Màn kết quả và hồ sơ công khai hiện Elo kể cả sau khi tải lại trang.

**Architecture:**
- Backend chỉ đọc thêm, **không migration**: số liệu sau ván đã nằm sẵn trong DB (`rating_changes`, `point_transactions` với `reason='game_win'` và `ref` = id ván, `xp_awards`, `rank_changes`). Thêm `Game.outcome` đọc từ các bảng đó; `GetPublicProfile` điền `ratings` và `games_played`.
- Web: `RealtimeProvider` mở socket khách **theo nhu cầu** (chỉ khi một trang cần, ví dụ đang xem ván), lộ `connectionId` từ `Hello`, và cho các tính năng đăng ký nghe sự kiện qua `useServerEvent` thay vì nhồi thêm vào `switch` của provider.
- Trạng thái hàng đợi nằm trong cache `GetMe` (`Me.queue`), trạng thái hệ thống nằm trong cache `GetSystemStatus`; sự kiện realtime chỉ ghi vào hai cache đó.
- Xem ván dùng lại trang `/van/$id`: người không ngồi trong ván thấy chế độ khán giả. `/van/$id`, `/nguoi-choi/$id`, `/bang-xep-hang`, `/xem` mở cho khách; sảnh `/` vẫn cần đăng nhập.

**Tech Stack:** giữ nguyên. Backend Go 1.27, connect-go, pgx + sqlc, testenv (testcontainers). Web React 19, Vite, TanStack Router/Query, `@connectrpc/connect-query`, Vitest + Testing Library, `createRouterTransport`. Không thêm dependency.

**Spec:**
- `docs/superpowers/specs/2026-11-27-web-player-app-design.md` (§6.3, §6.9, §9.2, §9.3; mục "Ngoài phạm vi" được thay bằng kế hoạch này).
- API giai đoạn 3: `docs/superpowers/plans/2026-11-27-phase-3-matchmaking-community.md` (Task 4, 5, 7, 8, 10, 11, 12) và mục "Ghi chú cho frontend" trong `2026-11-27-phase-3-followups.md`.
- Hiện trạng web: `docs/superpowers/plans/2026-11-27-web-player-app-handover.md`.

## Global Constraints

### Repo và phối hợp
- Worktree `.claude/worktrees/web-community-b4597c`, branch `feature/quandh/web_community`, tách từ `develop` @ `8e5a8eb`. Không push. Không bao giờ push remote `openai`. Không merge vào `develop`.
- Không sửa `frontend/apps/admin/**`, `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `00002_asset_catalog.sql`, target `seed`, code cũ (`backend/`, `dist/`, `drizzle/`, `package.json` gốc, `.openai/`), worktree trong `.Codex`.
- Phiên `phase4-admin` đang sửa `backend-go/internal/{admin,game,progression,report,system}`. Thay đổi backend ở đây phải nhỏ và tách bạch: code mới đặt ở **file mới** (`internal/game/results.go`, `db/queries/game_results.sql`); chỉ sửa vài dòng ở `internal/game/{convert,service}.go`, `internal/account/service.go`, `proto/monarch/v1/common.proto`. Không thêm migration. Sinh code bằng `make gen`; khi merge, file sinh ra được sinh lại.
- Commit kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

### Nội dung và giao diện
- UI tiếng Việt, code/comment tiếng Anh. Giữ token màu/font của `packages/ui/src/tokens.css`. Dùng component sẵn có (`components/ui/{button,card,dialog,input}.tsx`, `toast`, `pager`, `avatar`, `rank-badge`, `ratings-list`).
- Client không bao giờ gửi khung nào lên WebSocket. Mọi lệnh đi qua Connect.
- Lỗi RPC hiển thị bằng `errorMessage()` (`src/lib/errors.ts`): thông điệp tiếng Việt của server được ưu tiên. Không tự viết lại thông điệp server đã có (`MsgMaintenance`, `MsgHasActiveGame`, `MsgVerifyForRated`, `MsgBadTimeControl`, `MsgCannotReportSelf`, `MsgAlreadyReported`, `MsgNotInGame`).
- Thể thức ghép trận = `PRESETS` trong `src/game/presets.ts` (9 thể thức, không có "Không giới hạn").

### Giá trị cố định từ backend
- Hàng đợi: server gửi `QueueStatus` lúc vào/rời hàng và định kỳ mỗi **5 giây** chờ. `MatchFound`/`GameStarted` kết thúc trạng thái chờ; server **không** gửi `QueueStatus{in_queue:false}` cho ván ghép được. Bật bảo trì thì server xoá hàng đợi và gửi `QueueStatus{in_queue:false}`.
- Khán giả: mỗi kết nối xem tối đa **3** ván. `WatchGame` trả OK nhưng lệnh áp bất đồng bộ; vé mới → `connection_id` mới → phải gọi `WatchGame` lại. Ván kết thúc thì server tự giải phóng suất xem.
- `IssueTicket` không có phiên hợp lệ thì cấp vé khách (`Hello.guest = true`). Đang đăng nhập mà nhận `Hello.guest = true` ⇒ phiên đã hết hạn.
- `ListLiveGames` chỉ liệt kê ván ghép trận, không kèm nước đi. Ván phòng riêng vẫn xem được qua id. `GetGame` của người lạ trên ván `waiting` trả `NotFound`.
- Bảng xếp hạng: top **100**, `page_size` tối đa **50**, `page` bắt đầu từ **1**. Elo cần ≥ **10** ván trong **30** ngày; mùa cần ≥ **1** ván. Cache server **60 giây**.
- Báo cáo: `details` tối đa **1000** ký tự; lý do `CHEATING`, `ABUSE`, `STALLING`, `OTHER`; rate limit 10/giờ.
- Banner và thông điệp bảo trì tối đa **500** ký tự.

### Kiểm thử
- Go: test cần Docker gắn `if testing.Short() { t.Skip(...) }`, dùng `internal/testenv`. RED phải là assertion thật khi có thể.
- Web: Vitest + Testing Library, transport giả `createRouterTransport`, `FakeWebSocket` như `src/pages/lobby.test.tsx`; dựng app bằng `renderApp(path, transport)` (`src/test/render.tsx`).
- Mỗi task web chạy `cd frontend && pnpm --filter @monarch/web test && pnpm --filter @monarch/web typecheck && pnpm lint` trước khi commit.

## Review Focus

1. **Socket kết nối lại khi đang xem hoặc đang chờ ghép:** `connection_id` đổi; khán giả phải được `WatchGame` lại và lấy snapshot `GetGame` mới; người đang chờ phải thấy đúng trạng thái hàng đợi từ `GetMe`. → `useWatchGame re-watches on a new connection id` (Task 7), `queue state survives reconnect` (Task 5)
2. **Tìm được trận khi người dùng không ở sảnh** (đang ở cửa hàng, lịch sử…): vẫn được chuyển vào ván và chỉ báo trạng thái chờ biến mất. → `match found navigates from any page` (Task 5)
3. **Hai tab cùng chờ ghép:** tab nào cũng nhận `MatchFound`; cả hai chuyển vào cùng một ván, không tab nào kẹt ở trạng thái chờ. → cùng test trên, giả lập sự kiện tới khi đang ở trang khác (Task 5)
4. **Cookie hết hạn giữa chừng:** socket lặng lẽ thành khách (`Hello.guest`) — phải coi là mất phiên, không được tiếp tục như đã đăng nhập. → `logged-in Hello.guest triggers auth lost` (Task 3)
5. **Khách mở link `/van/<id>` của ván đang chờ hoặc ván không tồn tại:** hiện "Không tìm thấy ván" và nút về trang xem live, không chuyển đi đăng nhập, không lỗi trắng trang. → `guest opening a waiting game sees not found` (Task 7)

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `proto/monarch/v1/common.proto` | `message GameOutcome`, `Game.outcome = 21` |
| `backend-go/db/queries/game_results.sql` (mới) | 4 query đọc số liệu sau ván theo danh sách ván |
| `backend-go/internal/game/results.go` (mới) | `loadOutcomes`: gom số liệu thành `GameOutcome` cho từng ván |
| `backend-go/internal/game/{service,convert}.go` | Gắn `outcome` trong `GetGame`, `ListMyGames` |
| `backend-go/internal/account/service.go` | `GetPublicProfile` điền `ratings`, `games_played` |
| `frontend/apps/web/src/realtime/realtime-provider.tsx` | Socket khách theo nhu cầu, `connectionId`, `Hello.guest`, kênh `useServerEvent` |
| `frontend/apps/web/src/system/*` (mới) | `useSystemStatus`, `SystemBanner`, `useMaintenance` |
| `frontend/apps/web/src/matchmaking/*` (mới) | `useQueue`, `MatchmakingCard`, `QueueIndicator`, `MatchWatcher` |
| `frontend/apps/web/src/pages/leaderboard.tsx` (mới), `src/components/leaderboard-preview.tsx` (mới) | Bảng xếp hạng, thẻ xem nhanh ở sảnh |
| `frontend/apps/web/src/components/ui/tabs.tsx` (mới) | Tablist có ARIA + phím mũi tên, dùng cho bảng xếp hạng và cửa hàng |
| `frontend/apps/web/src/game/{use-watch-game.ts,spectator-panel.tsx}` (mới), `game-page.tsx` | Chế độ khán giả trên `/van/$id` |
| `frontend/apps/web/src/pages/live.tsx` (mới), `src/components/live-preview.tsx` (mới) | Danh sách ván live, thẻ xem nhanh ở sảnh |
| `frontend/apps/web/src/report/report-dialog.tsx` (mới) | Hộp báo cáo người chơi |
| `frontend/apps/web/src/game/{result-dialog,game-row}.tsx` | Đọc `game.outcome` |
| `frontend/apps/web/src/{router.tsx,components/layout.tsx,pages/lobby.tsx}` | Route mới, điều hướng, thay ô "Sắp có" |

---

### Task 1: Backend — `Game.outcome` lưu lại Elo/điểm/XP của ván

**Files:**
- Modify: `proto/monarch/v1/common.proto`, `backend-go/internal/game/service.go` (`GetGame` ~:155-190, `ListMyGames` ~:199-240), `backend-go/internal/game/convert.go` (chữ ký `toProto` giữ nguyên; gắn `outcome` sau khi gọi)
- Create: `backend-go/db/queries/game_results.sql`, `backend-go/internal/game/results.go`
- Test: `backend-go/internal/game/results_test.go`

**Interfaces:**
- Produces (proto, `common.proto`):
  ```proto
  // GameOutcome is what a finished game changed. Unset on unfinished,
  // aborted and annulled games.
  message GameOutcome {
    int32 white_rating_delta = 1;
    int32 black_rating_delta = 2;
    // Points credited to the winner (0 for draws, early quits, daily cap).
    int64 points_awarded = 3;
    // The caller's own progression; zero when the caller did not play or
    // progression has not been processed yet (see progression_ready).
    int64 xp_gained = 4;
    int32 rank_delta = 5;
    int32 rank_points = 6;
    RankTier tier = 7;
    uint32 division = 8;
    bool progression_ready = 9;
  }
  ```
  và `Game.outcome = 21` (`GameOutcome`).
- Produces (sqlc, `game_results.sql`):
  - `ListRatingChangesByGames(game_ids uuid[])` → `game_id, user_id, delta`;
  - `ListWinPointsByGames(user_ids uuid[], refs text[])` → `ref, user_id, delta` với `reason = 'game_win' AND user_id = ANY(user_ids) AND ref = ANY(refs)` (lọc theo `user_id` để dùng `point_transactions_user_idx`);
  - `ListXPAwardsForUser(user_id uuid, game_ids uuid[])` → `game_id, xp`, `annulled_at IS NULL`;
  - `ListRankChangesForUser(user_id uuid, game_ids uuid[])` → `game_id, delta, points_after`, `annulled_at IS NULL`.
- Produces (Go): `func loadOutcomes(ctx context.Context, q *db.Queries, games []db.Game, viewer uuid.UUID) (map[uuid.UUID]*monarchv1.GameOutcome, error)` trong `results.go`. Chỉ ván `status='finished'` và termination khác `annulled` có outcome. `viewer == uuid.Nil` (khách) hoặc không phải người chơi thì phần XP/rank để trống. `tier`/`division` tính từ `points_after` bằng `progression.TierOf` (`internal/progression/rules.go:119`). Mỗi lần gọi tối đa 4 query, không N+1.
- `GetGame` và `ListMyGames` gắn `outcome`. `ListLiveGames` không đổi.

- [ ] **Step 1: Viết test hỏng** trong `results_test.go` (dựng ván rated blitz kết thúc bằng chiếu hết theo cách `finish_test.go` đang làm, ví dụ helper `pairMate`):
  - `TestGameOutcomeAfterRatedMate`: `GetGame` của người thắng có `outcome.white_rating_delta`/`black_rating_delta` bằng đúng delta trong `GameEnded`, khác 0 và trái dấu; `points_awarded` bằng điểm thắng trong settings. Sau khi chạy xử lý progression (như `internal/progression/finish_test.go`): người thắng có `progression_ready == true`, `xp_gained > 0`, `tier` khác UNSPECIFIED; người thua có `xp_gained` bằng XP thua.
  - `TestGameOutcomeViewerScoped`: người thứ ba và khách (`testenv` guest client) gọi `GetGame` cùng ván: delta Elo và điểm giống hệt, `xp_gained == 0`, `progression_ready == false`.
  - `TestListMyGamesCarriesOutcome`: `ListMyGames` của người thắng trả cùng `outcome` như `GetGame`.
  - `TestGameOutcomeUnsetWhenNotFinished`: ván đang chơi và ván bị huỷ (`Abort`) có `outcome == nil`. Ván casual kết thúc có outcome với delta Elo bằng 0.
- [ ] **Step 2:** Chạy `cd backend-go && go test ./internal/game/ -run 'Outcome|CarriesOutcome' -count=1`. Kỳ vọng FAIL (outcome nil).
- [ ] **Step 3: Cài đặt** proto + query + `results.go`, chạy `make gen` (Go + sqlc + TS).
- [ ] **Step 4:** Chạy `cd backend-go && go test ./internal/game/ ./internal/progression/ -count=1` rồi `make gen && git diff --exit-code -- backend-go/gen frontend/packages/api/src/gen` (idempotent). Kỳ vọng PASS và diff sạch.
- [ ] **Step 5: Commit** `feat(game): Game.outcome trả Elo, điểm, XP đã lưu của ván`.

---

### Task 2: Backend — `GetPublicProfile` điền `ratings` và `games_played`

**Files:**
- Modify: `backend-go/internal/account/service.go` (`GetPublicProfile` :293-314; tách phần dựng `ratings` có mặc định đang nằm trong `me()` :123-129 thành helper dùng chung)
- Test: `backend-go/internal/account/service_test.go`

**Interfaces:**
- Produces: `func ratingsWithDefaults(rows []db.Rating) []*monarchv1.Rating` (đủ 3 thể thức, thiếu thì `rating.Initial`, `games = 0`, thứ tự BULLET, BLITZ, RAPID). `me()` và `GetPublicProfile` cùng dùng.
- `games_played` = `CountUserGames(user, status='finished')` (mọi ván đã kết thúc, cả casual).

- [ ] **Step 1: Viết test hỏng:**
  - `TestPublicProfileNewPlayer`: tài khoản mới → `ratings` có 3 phần tử, đều bằng 1200 và `games == 0`; `games_played == 0`.
  - `TestPublicProfileAfterRatedGame`: sau một ván rated blitz kết thúc → `ratings` blitz khác 1200 và `games == 1`; `games_played == 1`; khách gọi được và nhận cùng số liệu.
- [ ] **Step 2:** Chạy `cd backend-go && go test ./internal/account/ -run PublicProfile -count=1`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Chạy `cd backend-go && go test ./internal/account/ -count=1`. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(account): hồ sơ công khai trả Elo và số ván`.

---

### Task 3: Web — realtime cho khách, `connectionId`, kênh sự kiện

**Files:**
- Modify: `frontend/apps/web/src/realtime/realtime-provider.tsx`
- Test: `frontend/apps/web/src/realtime/realtime-provider.test.tsx`

**Interfaces:**
- Produces (export từ `realtime-provider.tsx`):
  - `useConnectionId(): string | undefined` — `Hello.connection_id` của socket đang mở; `undefined` khi chưa có hoặc đã đóng. Đổi giá trị mỗi lần kết nối lại.
  - `useGuestRealtime(enabled: boolean): void` — trang gọi khi cần socket dù là khách. Provider đếm số trang đang cần; khách chỉ mở socket khi đếm > 0 và `useMe()` đã xác định là khách (`isGuest`), đóng khi về 0. Người đã đăng nhập luôn có socket như cũ.
  - `useServerEvent(handler: (ev: ServerEvent) => void): void` — đăng ký nghe mọi sự kiện đã parse (sau khi provider tự xử lý xong). Handler mới nhất được dùng (ref), không cần memo.
- Hành vi:
  - Đang đăng nhập mà `Hello.guest == true` → đóng socket, không kết nối lại, gọi `onAuthLost`.
  - Socket khách: owner key `"guest"`; chuyển khách ↔ người dùng thì đóng socket cũ, mở lại sạch (như đổi user hiện nay).
  - Không đổi logic `seq`, backoff, snapshot hiện có.

- [ ] **Step 1: Viết test hỏng:**
  - `guest socket opens only on demand`: khách, không ai gọi `useGuestRealtime` → không có `IssueTicket`, không `WebSocket`. Render component gọi `useGuestRealtime(true)` → có một socket; unmount → socket đóng.
  - `exposes connection id from hello and clears on close`: sau frame `hello{connectionId:"c1"}` hook trả `"c1"`; đóng socket → `undefined`; kết nối lại với `hello{connectionId:"c2"}` → `"c2"`.
  - `logged-in Hello.guest triggers auth lost`: đăng nhập, frame `hello{guest:true}` → `onAuthLost` được gọi đúng 1 lần, không mở socket mới.
  - `useServerEvent receives parsed events`: frame `queueStatus{inQueue:true}` tới handler với `payload.case === "queueStatus"`.
- [ ] **Step 2:** Chạy `cd frontend && pnpm --filter @monarch/web test realtime-provider`. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.** Nếu file vượt ~350 dòng, tách phần `connect`/vòng đời socket sang `realtime/socket.ts`.
- [ ] **Step 4:** Chạy test + typecheck + lint của web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): socket khách theo nhu cầu, connection id, nghe sự kiện`.

---

### Task 4: Web — trạng thái hệ thống: banner và bảo trì

**Files:**
- Create: `frontend/apps/web/src/system/system-status.ts`, `frontend/apps/web/src/system/system-banner.tsx`
- Modify: `frontend/apps/web/src/components/layout.tsx` (thay dòng `Announcement` hiện tại; sửa menu avatar đóng bằng Escape và bấm ra ngoài), `frontend/apps/web/src/realtime/realtime-provider.tsx` (bỏ state `announcement` cũ và `useAnnouncement`), `frontend/apps/web/src/pages/lobby.tsx` (khoá Tạo phòng/Vào phòng khi bảo trì)
- Test: `frontend/apps/web/src/system/system-banner.test.tsx`, cập nhật `lobby.test.tsx`, `realtime-provider.test.tsx`

**Interfaces:**
- Consumes: `useServerEvent` (Task 3).
- Produces:
  - `useSystemStatus(): { maintenance: boolean; maintenanceMessage: string; banner: string }` — `useQuery(SystemService.method.getSystemStatus, {}, { staleTime: 30_000, refetchOnWindowFocus: true })`; mặc định toàn `false`/`""` khi chưa có dữ liệu hoặc lỗi.
  - `useMaintenance(): boolean`.
  - `SystemEvents` — component không vẽ gì, mount trong `Layout`; nhận `Announcement` qua `useServerEvent` và `setQueryData` cache `GetSystemStatus` thành `{maintenance, maintenanceMessage: message, banner}`.
  - `SystemBanner` trong `Layout`, ngay dưới thanh trên:
    - bảo trì: dải cảnh báo `role="alert"`: "Hệ thống đang bảo trì" + `maintenanceMessage` (nếu có) + "Ván đang chơi vẫn tiếp tục." Không đóng được.
    - banner: dải `role="status"` với nội dung banner và nút đóng (`aria-label="Ẩn thông báo"`); đã đóng thì ẩn cho tới khi nội dung banner đổi (nhớ trong `sessionStorage`, khoá `monarch.banner.dismissed`).
- Sảnh: khi bảo trì, nút "Tạo phòng" và "Vào phòng" bị `disabled`, hiện dòng "Đang bảo trì, tạm thời chưa thể bắt đầu ván mới."

- [ ] **Step 1: Viết test hỏng:**
  - `shows banner from GetSystemStatus and hides it after dismiss`; nội dung banner đổi qua sự kiện `announcement{banner:"Mới"}` thì hiện lại.
  - `maintenance announcement shows alert and disables room creation` (trong `lobby.test.tsx`).
  - `maintenance off clears the alert`.
  - `avatar menu closes on Escape and outside click`.
- [ ] **Step 2:** Chạy test web. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): banner và chế độ bảo trì từ topic system`.

---

### Task 5: Web — ghép trận

**Files:**
- Create: `frontend/apps/web/src/matchmaking/{use-queue.ts,matchmaking-card.tsx,queue-indicator.tsx,match-watcher.tsx}`
- Modify: `frontend/apps/web/src/pages/lobby.tsx` (bỏ ô "Ghép trận" trong mảng "Sắp có", thêm `MatchmakingCard`), `frontend/apps/web/src/components/layout.tsx` (mount `MatchWatcher`, hiện `QueueIndicator` ở thanh trên), `frontend/apps/web/src/App.tsx` hoặc `router.tsx` nếu cần truyền hàm điều hướng
- Test: `frontend/apps/web/src/matchmaking/matchmaking.test.tsx`

**Interfaces:**
- Consumes: `useServerEvent` (Task 3), `useMaintenance` (Task 4), `serverNow()` (`realtime/clock-offset.ts`), `PRESETS`.
- Produces:
  - `useQueue(): { queue: { timeControl: TimeControl; rated: boolean; joinedAtMs: number } | undefined; join(tc: TimeControl, rated: boolean): Promise<void>; leave(): Promise<void>; pending: boolean; error: string | undefined }`. Nguồn: `me.queue` trong cache `GetMe`.
  - `MatchWatcher` (mount trong `Layout`, không vẽ gì), qua `useServerEvent`:
    - `queueStatus{inQueue:true}` → ghi `me.queue` = `{timeControl, rated, joinedAt = serverNow() − waitedSeconds·1000}`;
    - `queueStatus{inQueue:false}` → xoá `me.queue`; nếu `useMaintenance()` đang bật thì toast "Hàng đợi đã bị huỷ vì hệ thống bảo trì." (tone `info`);
    - `matchFound{gameId}` hoặc `gameStarted` (khi đang có `me.queue`) → xoá `me.queue`, invalidate `GetMe`, toast "Đã tìm được đối thủ!" và điều hướng `/van/$gameId` (một lần cho mỗi `gameId`).
  - `MatchmakingCard` (sảnh): lưới 9 nút thể thức theo nhóm Bullet/Blitz/Rapid (dùng lại cách vẽ của thẻ Tạo phòng), công tắc "Tính Elo" (mặc định bật nếu email đã xác minh; tắt và khoá kèm lời nhắc nếu chưa), nút "Tìm trận" → `JoinQueue`. Đang chờ: hiện thể thức, Elo/không Elo, thời gian chờ `m:ss` (đếm theo `serverNow() − joinedAtMs`, cập nhật mỗi giây), số người trong hàng (từ `QueueStatus.players_in_pool` gần nhất, ẩn nếu chưa có), nút "Huỷ tìm" → `LeaveQueue`. Bảo trì hoặc đang có ván dở (`me.activeGameId`) → nút bị khoá kèm lý do.
  - `QueueIndicator` (thanh trên, mọi trang có layout): khi đang chờ, hiện "Đang tìm trận m:ss" + nút ✕ (`aria-label="Huỷ tìm trận"`).
- Lỗi `JoinQueue` hiện bằng `errorMessage()` dưới nút.

- [ ] **Step 1: Viết test hỏng** (`matchmaking.test.tsx`):
  - `joins the queue and shows waiting state`: chọn 3+0, bấm "Tìm trận" → transport nhận `JoinQueue{timeControl:{initialSeconds:180}, rated:true}`; sự kiện `queueStatus{inQueue:true, waitedSeconds:0, playersInPool:4}` → thấy "Đang tìm" và "4".
  - `queue state survives reconnect`: `GetMe` trả `me.queue` sẵn có → sảnh mở thẳng ở trạng thái chờ với thời gian chờ tính từ `joinedAt`.
  - `leave clears waiting state`: bấm "Huỷ tìm" → `LeaveQueue`; `queueStatus{inQueue:false}` → về lại lưới thể thức.
  - `match found navigates from any page`: đang chờ, đứng ở `/cua-hang`, sự kiện `matchFound{gameId:"g1"}` → URL thành `/van/g1`, chỉ báo ở thanh trên biến mất. Sự kiện lặp lại cùng `gameId` không điều hướng thêm.
  - `maintenance clears queue with a notice`: bảo trì bật + `queueStatus{inQueue:false}` → toast có "bảo trì".
  - `rated toggle locked when email unverified`.
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): ghép trận theo thể thức`.

---

### Task 6: Web — bảng xếp hạng

**Files:**
- Create: `frontend/apps/web/src/components/ui/tabs.tsx`, `frontend/apps/web/src/pages/leaderboard.tsx`, `frontend/apps/web/src/components/leaderboard-preview.tsx`
- Modify: `frontend/apps/web/src/router.tsx` (route `/bang-xep-hang` dưới `layoutRoute`, không guard; chuyển `/nguoi-choi/$id` ra khỏi `authedRoute`), `frontend/apps/web/src/components/layout.tsx` (link "Xếp hạng" ở desktop và thanh dưới điện thoại; "Bộ sưu tập" chuyển khỏi thanh dưới vào menu avatar — xem "Trả lời của chủ dự án" số 1), `frontend/apps/web/src/pages/lobby.tsx` (thay ô "Bảng xếp hạng"), `frontend/apps/web/src/pages/shop.tsx` (dùng `Tabs`), `frontend/apps/web/src/pages/public-profile.tsx` (chạy được khi là khách)
- Test: `frontend/apps/web/src/pages/leaderboard.test.tsx`, `frontend/apps/web/src/components/ui/tabs.test.tsx`

**Interfaces:**
- Produces:
  - `Tabs<T extends string>({ label, value, options: {value: T; label: string}[], onChange, children })` — `role="tablist"`/`tab`/`tabpanel`, `aria-selected`, `aria-controls`, roving `tabIndex`, phím ←/→/Home/End.
  - Route `/bang-xep-hang` với search `{ loai?: "elo" | "mua"; the_thuc?: "bullet" | "blitz" | "rapid"; trang?: number }` (mặc định `elo`, `blitz`, `1`), validate bằng `validateSearch`.
  - Trang: hai lớp tab (Elo / Rank mùa; Bullet / Blitz / Rapid), bảng `rank`, người chơi (avatar + tên, link `/nguoi-choi/$id`), cột số: Elo + số ván, hoặc `RankBadge` (tier/division) + điểm rank + số ván. Dòng của chính mình được tô nổi khi đã đăng nhập. `Pager` với `page_size` 50 (tối đa 2 trang). Rỗng: Elo → "Chưa có ai đủ điều kiện. Cần ít nhất 10 ván tính Elo trong 30 ngày."; mùa → "Mùa này chưa có ván xếp hạng nào."
  - `LeaderboardPreview` (sảnh): top 5 Elo Blitz + link "Xem bảng xếp hạng".

- [ ] **Step 1: Viết test hỏng:**
  - `tabs move focus with arrow keys and select`.
  - `renders elo leaderboard for guests`: khách mở `/bang-xep-hang` không bị chuyển về đăng nhập; transport nhận `GetLeaderboard{category:BLITZ, kind:ELO, page:{page:1,pageSize:50}}`; thấy hạng, tên, Elo.
  - `switches to season rank`: bấm tab "Rank mùa" → request `kind:SEASON_RANK`, thấy tên bậc rank; URL có `loai=mua`.
  - `highlights own row` và `empty state message`.
  - `guest can open public profile` (route `/nguoi-choi/$id` không còn guard).
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.** Cửa hàng chuyển sang `Tabs`, test cửa hàng cũ phải vẫn qua.
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): bảng xếp hạng Elo và rank mùa`.

---

### Task 7: Web — chế độ khán giả trên `/van/$id`

**Files:**
- Create: `frontend/apps/web/src/game/use-watch-game.ts`, `frontend/apps/web/src/game/spectator-panel.tsx`
- Modify: `frontend/apps/web/src/router.tsx` (chuyển `/van/$id` ra khỏi `authedRoute`), `frontend/apps/web/src/game/game-page.tsx`, `frontend/apps/web/src/game/board-view.tsx` (bàn không tương tác có `aria-disabled="true"`), `frontend/apps/web/src/game/clock.ts` (`formatClock` trả `"0:00"` cho `NaN`/âm)
- Test: `frontend/apps/web/src/game/use-watch-game.test.tsx`, cập nhật `game-page.test.tsx`, `clock.test.ts`

**Interfaces:**
- Consumes: `useConnectionId`, `useGuestRealtime` (Task 3).
- Produces:
  - `useWatchGame(gameId: string, enabled: boolean): void` — `enabled` = người xem không ngồi trong ván và ván `ACTIVE`. Khi bật: `useGuestRealtime(true)`; mỗi khi `connectionId` có giá trị mới → `WatchGame{gameId, connectionId}`, xong thì invalidate `GetGame(gameId)` để lấy snapshot sau khi đã đăng ký. Khi tắt/unmount/đổi ván → `UnwatchGame` với `connectionId` đã watch (bỏ qua lỗi). Lỗi `WatchGame` khác `FailedPrecondition` → thử lại ở lần kết nối sau, không toast.
  - Trang ván, khi `myColorIn(...) === UNSPECIFIED`:
    - bàn trắng ở dưới (nút lật giữ nguyên), không cho đi quân, ẩn `GameActions`;
    - hai thanh người chơi có Elo (từ `GetPublicProfile`), đồng hồ chạy như người chơi thấy;
    - nhãn "Đang xem trực tiếp" khi `ACTIVE`; khi ván kết thúc: dòng kết quả (nhãn kết quả + lý do từ `labels.ts`) và thay đổi Elo hai bên nếu có (`game.outcome`, Task 10 đọc cùng nguồn) thay cho hộp kết quả của người chơi; ván `FINISHED`/`ABORTED` mở từ đầu thì vào thẳng chế độ xem lại như hiện nay;
    - `GetGame` trả `NotFound` → "Không tìm thấy ván này. Ván có thể chưa bắt đầu hoặc không tồn tại." + link "Xem các ván đang diễn ra" (`/xem`, route có ở Task 8 — task này dùng link tới `/` nếu Task 8 chưa có, Task 8 đổi lại).
  - Khách xem: không có guard; nút cần đăng nhập không xuất hiện.

- [ ] **Step 1: Viết test hỏng:**
  - `useWatchGame re-watches on a new connection id`: hello `c1` → `WatchGame{connectionId:"c1"}`; socket đóng, hello `c2` → `WatchGame{connectionId:"c2"}`; mỗi lần đều có một lần gọi lại `GetGame`.
  - `unwatches on unmount and when the game ends`.
  - `guest watches an active game`: khách mở `/van/g1` (ván `ACTIVE`, người lạ) → không chuyển trang, bàn có `aria-disabled="true"`, không có nút "Đầu hàng"; sự kiện `moveMade` (version + 1) cập nhật biên bản.
  - `guest opening a waiting game sees not found`: `GetGame` trả `NotFound` → thấy thông báo, không chuyển về đăng nhập.
  - `player view unchanged`: người chơi vẫn thấy nút hành động và không gọi `WatchGame`.
  - `formatClock handles NaN`.
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): xem ván trực tiếp, cả khi chưa đăng nhập`.

---

### Task 8: Web — danh sách ván live

**Files:**
- Create: `frontend/apps/web/src/pages/live.tsx`, `frontend/apps/web/src/components/live-preview.tsx`
- Modify: `frontend/apps/web/src/router.tsx` (route `/xem` dưới `layoutRoute`, không guard), `frontend/apps/web/src/components/layout.tsx` (link "Xem live"; thanh dưới điện thoại chốt thứ tự Sảnh, Xem live, Xếp hạng, Cửa hàng, Lịch sử), `frontend/apps/web/src/pages/lobby.tsx` (thay ô cuối cùng "Xem ván live", xoá hẳn mảng "Sắp có"), `frontend/apps/web/src/game/game-page.tsx` (link "Không tìm thấy" trỏ `/xem`), `frontend/apps/web/src/pages/auth/login.tsx` (link phụ "Xem ván đang diễn ra" và "Bảng xếp hạng" cho khách)
- Test: `frontend/apps/web/src/pages/live.test.tsx`, cập nhật `lobby.test.tsx`

**Interfaces:**
- Produces:
  - Trang `/xem`: `ListLiveGames{page:{page, pageSize:20}}`, `refetchInterval: 15_000`. Mỗi ván: hai người chơi (avatar + tên), thể thức (`labels.ts`), nhãn "Tính Elo"/"Giao hữu", → link `/van/$id`. Rỗng: "Hiện chưa có ván nào đang diễn ra." + link "Tìm trận" về `/`. Dùng `Pager` khi `total > 20`.
  - `LivePreview` (sảnh): 5 ván đầu + link "Xem tất cả".
  - Sảnh sau task này: `MatchmakingCard`, Tạo phòng, Vào phòng, `LivePreview`, `LeaderboardPreview`; không còn chữ "Sắp có".
- [ ] **Step 1: Viết test hỏng:** `lists live games for guests` (khách mở `/xem`, thấy tên hai người và link tới `/van/<id>`), `empty state`, `lobby has no coming-soon tiles` (không còn text "Sắp có").
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): danh sách ván đang diễn ra`.

---

### Task 9: Web — báo cáo người chơi

**Files:**
- Create: `frontend/apps/web/src/report/report-dialog.tsx`
- Modify: `frontend/apps/web/src/components/ui/dialog.tsx` (bẫy focus: focus phần tử đầu khi mở, Tab/Shift+Tab vòng trong hộp, trả focus về phần tử đã mở khi đóng), `frontend/apps/web/src/pages/public-profile.tsx`, `frontend/apps/web/src/game/game-page.tsx` (hoặc `player-bar.tsx`)
- Test: `frontend/apps/web/src/report/report-dialog.test.tsx`, `frontend/apps/web/src/components/ui/dialog.test.tsx`

**Interfaces:**
- Produces: `ReportDialog({ open, onClose, target: UserSummary, gameId?: string })`:
  - lý do (nhóm radio): Gian lận (`CHEATING`), Lăng mạ, xúc phạm (`ABUSE`), Cố tình câu giờ (`STALLING`), Khác (`OTHER`); chưa chọn thì nút gửi bị khoá;
  - ô chi tiết tuỳ chọn, `maxLength` 1000, bộ đếm "n/1000";
  - gửi → `ReportPlayer{userId, gameId, reason, details}`; thành công → đóng hộp, toast "Đã gửi báo cáo. Quản trị viên sẽ xem xét." (`success`); lỗi → `errorMessage()` trong hộp.
- Nút "Báo cáo" (biểu tượng cờ, chữ "Báo cáo"):
  - hồ sơ công khai: khi không phải chính mình; khách bấm → chuyển `/dang-nhap?next=<trang hiện tại>`;
  - trang ván: trên thanh của đối thủ, chỉ khi mình là người chơi, kèm `gameId`.
- [ ] **Step 1: Viết test hỏng:** `dialog traps focus and restores it on close`; `submits a report with game id`; `shows server message on AlreadyExists` (transport trả `AlreadyExists` với "Bạn đã báo cáo người này, quản trị viên đang xem xét."); `no report button on own profile`; `guest report button redirects to login`.
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): báo cáo người chơi`.

---

### Task 10: Web — màn kết quả, lịch sử và hồ sơ đọc số liệu đã lưu

**Files:**
- Modify: `frontend/apps/web/src/game/result-dialog.tsx`, `frontend/apps/web/src/game/game-row.tsx`, `frontend/apps/web/src/game/spectator-panel.tsx`, `frontend/apps/web/src/pages/public-profile.tsx` (luôn hiện "Số ván", kể cả 0)
- Test: cập nhật `game-page.test.tsx`, `history.test.tsx`; thêm `frontend/apps/web/src/pages/public-profile.test.tsx`

**Interfaces:**
- Consumes: `Game.outcome` (Task 1), `PublicProfile.ratings`/`games_played` (Task 2).
- Produces: `function resultFigures(game: Game, myColor: Color, post: PostGame | undefined): { ratingDelta?: number; points?: number; xp?: number; rank?: {delta: number; tier: RankTier; division: number; points: number}; levelUp?: number; items: string[] }` trong `result-dialog.tsx` (hoặc `game/result-figures.ts` nếu cần test riêng). Ưu tiên `game.outcome`; XP/rank lấy từ outcome khi `progressionReady`, nếu chưa thì từ kho sự kiện; `levelUp` và đồ thưởng chỉ có từ kho sự kiện. Điểm chỉ hiện cho người thắng (như hiện nay).
- Lịch sử: cạnh kết quả hiện delta Elo của mình (`+8` xanh, `−8` đỏ) khi ván rated có outcome.

- [ ] **Step 1: Viết test hỏng:**
  - `result dialog shows elo after reload`: kho sự kiện rỗng, `GetGame` có `outcome{whiteRatingDelta:8, blackRatingDelta:-8, pointsAwarded:10, xpGained:30, progressionReady:true}` → hộp kết quả của người cầm trắng thấy "+8", "10", "30".
  - `falls back to event store before progression is ready`.
  - `history shows rating delta`.
  - `public profile shows ratings and games played` (bao gồm `gamesPlayed: 0` hiện "0").
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4:** Test + typecheck + lint web. Kỳ vọng PASS.
- [ ] **Step 5: Commit** `feat(web): màn kết quả và lịch sử đọc Elo/điểm/XP đã lưu`.

---

### Task 11: Chốt — kiểm thử tay, tài liệu

**Files:**
- Modify: `docs/superpowers/plans/2026-11-27-web-player-app-handover.md`, `docs/superpowers/specs/2026-11-27-web-player-app-design.md` (§2 "Ngoài phạm vi", §6.1 route, §6.3 số liệu sau ván, §9.2–9.3 đánh dấu đã làm)

- [ ] **Step 1:** `make gen && git diff --exit-code` sạch; `make test`; `cd frontend && pnpm -r typecheck && pnpm lint && pnpm --filter @monarch/web build`. Kỳ vọng tất cả PASS.
- [ ] **Step 2: Stack riêng** (không đụng `monarch-dev`): `docker compose -p monarch-wc -f deploy/compose.dev.yaml -f <override trong scratchpad>` đổi port (Postgres 15432, Redis 16379, Mailpit 11025/18025, API 18080/19090, web 15173, không chạy admin), `PUBLIC_ORIGINS=http://localhost:15173,http://127.0.0.1:15173`, `PUBLIC_URL=http://localhost:15173`; migrate + seed bằng lệnh có sẵn với cùng `-p`.
- [ ] **Step 3: Chơi thử trên trình duyệt** (hai phiên cookie: `localhost` và `127.0.0.1`, thêm một phiên khách):
  - ghép trận: hai phiên cùng vào 3+0 → cả hai được chuyển vào cùng ván; huỷ tìm; đổi trang khi đang chờ;
  - khách mở `/xem`, vào ván đang chơi, thấy nước đi tới trực tiếp; tải lại trang vẫn xem tiếp; ván kết thúc thấy kết quả;
  - màn kết quả sau khi tải lại vẫn có Elo/điểm/XP; hồ sơ công khai có Elo và số ván;
  - bảng xếp hạng (mùa có dữ liệu sau ván; Elo có thể rỗng vì chưa đủ 10 ván — kiểm trạng thái rỗng);
  - báo cáo từ trang ván và từ hồ sơ;
  - bảo trì: `api system maintenance on --message "…"` trong container API của stack riêng khi một phiên đang chờ ghép → dải bảo trì, hàng đợi bị huỷ có thông báo; tắt lại; banner bằng `api system banner --message "…"`.
- [ ] **Step 4:** Cập nhật handover (đã có gì, đã kiểm tra, lỗi còn lại, bước tiếp theo) và spec. Dọn stack riêng (`docker compose -p monarch-wc … down -v`).
- [ ] **Step 5: Commit** `docs(web): bàn giao tính năng cộng đồng`, worktree sạch, báo HEAD.

---

## Quyết định người lập kế hoạch tự chốt (chủ dự án kiểm tra giúp)

1. **Không migration:** số liệu sau ván đọc từ các bảng đã có. Điểm thắng tìm theo `point_transactions.ref` = id ván (lọc thêm `user_id` để dùng index sẵn có). `levelUp` và đồ thưởng không có trong `outcome` (cần thêm bảng hoặc truy vết `item_grants`); chúng vẫn hiện ngay sau ván nhờ sự kiện, mất khi tải lại.
2. **Elo/điểm của ván là công khai** (giống `GameEnded` đang phát cho cả khán giả); XP và rank mùa chỉ trả cho chính người chơi.
3. **`games_played`** đếm mọi ván đã kết thúc (cả giao hữu), không tính ván bị huỷ.
4. **Socket khách chỉ mở khi cần** (đang xem ván). Khách không nhận banner theo thời gian thực ở các trang khác; banner/bảo trì của khách lấy từ `GetSystemStatus` (làm mới khi quay lại tab, cũ tối đa 30 giây).
5. **Sảnh `/` vẫn cần đăng nhập.** Khách vào thẳng `/xem`, `/bang-xep-hang`, `/van/$id`, `/nguoi-choi/$id`, hoặc qua link ở trang đăng nhập.
6. **Không có số người đang xem** (backend không trả).
7. **Thẻ xem nhanh ở sảnh:** bảng xếp hạng lấy top 5 Elo Blitz.

## Trả lời của chủ dự án (2026-11-27: duyệt kế hoạch, theo mặc định)

1. **Điều hướng:** desktop hiện đủ 6 link (Sảnh, Xem live, Xếp hạng, Cửa hàng, Bộ sưu tập, Lịch sử). Thanh dưới điện thoại có 5 mục: Sảnh, Xem live, Xếp hạng, Cửa hàng, Lịch sử; "Bộ sưu tập" vào menu avatar (cạnh Hồ sơ, Đăng xuất).
2. **Báo cáo:** trên trang ván chỉ người chơi báo cáo được đối thủ; mọi người đã đăng nhập (kể cả khán giả) báo cáo từ hồ sơ công khai.
3. **Thẻ bảng xếp hạng ở sảnh:** top 5 Elo Blitz.
4. Các mục "Quyết định người lập kế hoạch tự chốt" ở trên được duyệt nguyên trạng.
