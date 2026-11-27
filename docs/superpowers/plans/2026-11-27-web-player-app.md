# App người chơi `apps/web` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Monarch player web app so two people can play a full online game with a clock in two browsers, plus profile, history, shop, collection/loadout, with a 2D and a 3D board behind a toggle.

**Architecture:** React SPA in `frontend/apps/web` following `apps/admin` (Vite, Tailwind v4, TanStack Router/Query, connect-query). Server state lives in TanStack Query; one WebSocket per tab pushes `ServerEvent`s that patch or invalidate the cache. A shared board controller (chess.js for hints only) feeds two thin renderers: `Board2D` (CSS grid) and lazy-loaded `Board3D` (three.js). Catalog files are served by a Vite plugin that reads the repo's `assets/` and `catalog.json` read-only.

**Tech Stack:** React 19, TypeScript 5.9, Vite 8, Vitest 5, Tailwind 4, @tanstack/react-router, @tanstack/react-query, @connectrpc/connect(-query/-web), @bufbuild/protobuf, chess.js, three, lucide-react.

**Spec:** `docs/superpowers/specs/2026-11-27-web-player-app-design.md` (approved 2026-11-27 with the defaults in its §10). Read it before any task. Background: `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md` §8.4, §8.5.

## Global Constraints

- Work only in `frontend/**`, `deploy/docker/proxy.Dockerfile`, `docs/**`. Never edit `backend-go/**`, `proto/**`, `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `backend/`, `dist/`, `drizzle/`, root `package.json`, `.openai/`. Do not port code from `dist/`.
- UI text Vietnamese; identifiers/comments English. Colors/fonts only via `packages/ui/src/tokens.css` variables (mapped in `apps/web/src/index.css` `@theme`, same names as admin).
- Server is authoritative: client never decides game state; any RPC response or `GetGame` snapshot overwrites local state. Never `ws.send` anything.
- Routes (exact): `/dang-nhap`, `/dang-ky`, `/quen-mat-khau`, `/dat-lai-mat-khau?token=`, `/xac-minh-email?token=`, `/`, `/phong/$code`, `/van/$id`, `/lich-su`, `/ho-so`, `/nguoi-choi/$id`, `/cua-hang`, `/bo-suu-tap`.
- Time-control presets (exact): Bullet 1+0, 2+1; Blitz 3+0, 3+2, 5+0, 5+3; Rapid 10+0, 10+5, 15+10; "Không giới hạn" = 0+0, always casual.
- Catalog files URL prefix: `/catalog-assets/` (never `/assets/`).
- Responsive down to 360 px wide. `pnpm -r build` and `pnpm -r test` (run in `frontend/`) must pass after every task.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Generated client: import services/schemas from `@monarch/api` (re-exports `src/gen`); do not edit `packages/api/src/gen`.

## Review Focus

1. Reload / reconnect mid-game: page must rebuild from `GetGame` with correct clocks and side to move, no duplicated moves.
2. Stale or out-of-order `MoveMade` (version ≤ current, or gap) must never rewind or skip the board; gap → refetch.
3. Opponent moves while my optimistic move is in flight (`expected_ply` mismatch): my move is dropped, server state shown, short toast.
4. Clock with skewed local time (device clock minutes off): display uses server offset, not local time.
5. Unverified-email user tries rated room: rated toggle locked with reminder; `PermissionDenied` from server shows Vietnamese message instead of crashing.

Each line is pinned by a test in Tasks 4, 5, 7, 2 respectively (marked "RF n").

---

### Task 1: App shell, auth state, layout

**Files:**
- Modify: `frontend/apps/web/package.json` (add deps: `@bufbuild/protobuf`, `@connectrpc/connect`, `@connectrpc/connect-query`, `@tanstack/react-query`, `@tanstack/react-router`, `clsx`, `tailwind-merge`, `lucide-react`; dev: `tailwindcss`, `@tailwindcss/vite` — same versions as `apps/admin/package.json`), `frontend/apps/web/vite.config.ts` (tailwind plugin, `@` alias), `frontend/apps/web/tsconfig.json` (paths `@/*`), `frontend/apps/web/src/main.tsx`, `frontend/apps/web/src/App.tsx`
- Create: `src/index.css`, `src/router.tsx`, `src/lib/auth.ts`, `src/lib/safe-next.ts`, `src/lib/errors.ts`, `src/components/layout.tsx`, `src/components/ui/{button,card,input,dialog}.tsx`, `src/components/toast.tsx`, `src/pages/placeholder.tsx`, `src/test/render.tsx`
- Delete: `src/App.test.tsx` placeholder content (replace), keep `src/setup-tests.ts`
- Test: `src/lib/safe-next.test.ts`, `src/App.test.tsx`

**Interfaces:**
- Produces:
  - `App({ router, transport? }: { router: AnyRouter; transport?: Transport })` — wraps `TransportProvider`, `QueryClientProvider`, `ToastProvider`, (later) `RealtimeProvider`.
  - `createAppRouter(history?: RouterHistory)`; every page registers in `router.tsx`. Unbuilt pages use `PlaceholderPage({ title })`.
  - `useMe(): { me: Me | undefined; isLoading: boolean; isGuest: boolean }` — `useQuery(AccountService.method.getMe)`, `retry: false`; `ConnectError` code `Unauthenticated` ⇒ `isGuest`.
  - `RequireAuth({ children })` — guest ⇒ `navigate({ to: "/dang-nhap", search: { next: location.href } })`.
  - `safeNext(raw: unknown): string` — returns `raw` only if string starting with `/` and not `//`, else `"/"`.
  - `errorMessage(err: unknown): string` — Vietnamese text from `ConnectError` (use server message when present, fallback by code: `Unauthenticated` "Bạn cần đăng nhập", `PermissionDenied` "Bạn không có quyền làm việc này", `ResourceExhausted` "Thao tác quá nhanh, thử lại sau", default "Có lỗi xảy ra, thử lại sau").
  - `useToast(): { show(text: string, tone?: "info" | "error" | "success"): void }`.
  - `renderApp(path: string, transport: Transport)` test helper in `src/test/render.tsx` (memory history + given transport).
  - Layout: top bar (logo, links Sảnh `/`, Cửa hàng, Bộ sưu tập, Lịch sử, points, level, avatar menu with Hồ sơ / Đăng xuất); bottom tab bar on `< 768px`; `nav` has `aria-label="Điều hướng chính"`.

- [ ] **Step 1: Write failing tests** — `safe-next.test.ts`: `safeNext("/van/1") === "/van/1"`, `safeNext("//evil.com") === "/"`, `safeNext("https://x") === "/"`, `safeNext(undefined) === "/"`. `App.test.tsx`: with `createRouterTransport` where `getMe` returns a `Me` (displayName "An", points 120, progress.level 3) → at `/` the nav "Điều hướng chính" shows "Cửa hàng", "Bộ sưu tập", "Lịch sử" and text "120"; with `getMe` throwing `new ConnectError("", Code.Unauthenticated)` → at `/lich-su` the heading "Đăng nhập" appears (redirect).
- [ ] **Step 2: Run** `pnpm --filter @monarch/web test` — expect FAIL.
- [ ] **Step 3: Implement** the files above. Copy the admin `@theme` block into `index.css`; keep fonts link in `index.html`. Login page can be a stub heading "Đăng nhập" in this task (Task 2 fills it).
- [ ] **Step 4: Run** `pnpm install` (in `frontend/`), `pnpm --filter @monarch/web test`, `pnpm -r build` — expect PASS.
- [ ] **Step 5: Commit** `feat(web): khung app, trạng thái đăng nhập, layout`.

### Task 2: Auth pages

**Files:**
- Create: `src/pages/auth/{login,register,forgot-password,reset-password,verify-email}.tsx`, `src/components/verify-banner.tsx`
- Modify: `src/router.tsx`, `src/components/layout.tsx` (render `VerifyBanner` when `me && !me.emailVerified`)
- Test: `src/pages/auth/auth.test.tsx`

**Interfaces:**
- Consumes: `useMe`, `safeNext`, `errorMessage`, `useToast`, `renderApp` (Task 1).
- Produces: after successful `login`/`register`, `queryClient.invalidateQueries()` then navigate to `safeNext(search.next)`. Logout (in layout menu) calls `AuthService.logout`, then `queryClient.clear()`, navigate `/dang-nhap`.

Behavior: register fields Tên hiển thị / Email / Mật khẩu (min 8 chars client hint; server decides). Verify page reads `token` from search, calls `verifyEmail` once on mount, shows "Đã xác minh email" or the error, link to `/`. Reset page: new password + confirm, calls `resetPassword`, success → link `/dang-nhap`. Forgot: email → `requestPasswordReset` → always show "Nếu email tồn tại, bạn sẽ nhận được thư hướng dẫn". Banner: "Email chưa xác minh — chỉ chơi được ván không tính Elo" + button "Gửi lại" (`resendVerificationEmail`).

- [ ] **Step 1: Write failing tests** — login submits `{email, password}` to `login` and lands on `next` (`/lich-su`); login error `Code.Unauthenticated` with message shows that message; verify page with `?token=abc` calls `verifyEmail({token:"abc"})` and shows "Đã xác minh email"; banner visible for `emailVerified=false`, clicking "Gửi lại" calls `resendVerificationEmail`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + build — PASS.
- [ ] **Step 5: Commit** `feat(web): đăng ký, đăng nhập, xác minh email, đặt lại mật khẩu`.

### Task 3: Catalog assets plugin and URL layer

**Files:**
- Create: `frontend/apps/web/vite-plugin-catalog-assets.ts`, `src/catalog/assets.ts`, `src/catalog/types.ts`
- Modify: `vite.config.ts` (register plugin), `tsconfig.json` include the plugin file
- Test: `frontend/apps/web/vite-plugin-catalog-assets.test.ts`, `src/catalog/assets.test.ts`

**Interfaces:**
- Produces:
  - `catalogAssets(opts?: { repoRoot?: string }): Plugin` — repoRoot defaults to `../../..` from the web app. Dev: middleware serves `GET /catalog-assets/<path>` from `<repoRoot>/assets/<path>` (reject `..`), and `GET /catalog-assets/manifest.json`. Build: `generateBundle` emits every file referenced by catalog.json plus `catalog-assets/manifest.json`.
  - `buildManifest(catalog: SeedItem[]): CatalogManifest` (exported, pure) — `CatalogManifest = Record<string, ManifestEntry>`; `ManifestEntry = { kind: "pieces3d" | "pieces2d" | "board"; version: number; format: string; files: Record<string, string> }` where for pieces3d `files = { model: "/catalog-assets/pieces3d/<id>/v<n>/model.glb" }` and `nodes` map kept as `nodes: Record<PieceCode,string>`; pieces2d `files[code] = url` for the 12 codes; board `files = { theme: url }`. Seed `manifest.path(s)` start with `assets/` → replace that prefix with `/catalog-assets/`. Read `catalog.json` to learn the exact seed shape for boards and 2D before coding.
  - `useCatalogManifest(): UseQueryResult<CatalogManifest>` (fetch `/catalog-assets/manifest.json`, `staleTime: Infinity`).
  - `pieceImageUrl(m: CatalogManifest, setId: string, code: PieceCode): string | undefined`; `pieceModel(m, setId): { url: string; nodes: Record<PieceCode,string> } | undefined`; `useBoardTheme(boardId: string): BoardTheme | undefined` where `BoardTheme = { light: string; dark: string; frame: string; trim: string }`.
  - `PieceCode = "wp"|"wn"|"wb"|"wr"|"wq"|"wk"|"bp"|"bn"|"bb"|"br"|"bq"|"bk"`.
  - Fallbacks when id unknown: default items (`is_default: true` per kind in catalog.json).

- [ ] **Step 1: Write failing tests** — `buildManifest` on a 3-item fixture (one per kind, copied shape from catalog.json) produces the URLs above; `pieceImageUrl(m,"ink-classic","wq")` returns `/catalog-assets/pieces2d/ink-classic/v1/wq.webp`; unknown set id falls back to default set.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + `pnpm -r build`; check `apps/web/dist/catalog-assets/manifest.json` exists and lists exactly the ids in catalog.json (same count) and every referenced file exists under `dist/catalog-assets/`.
- [ ] **Step 5: Commit** `feat(web): phục vụ asset catalog qua plugin Vite`.

### Task 4: Realtime connection, clock offset, game cache updates

**Files:**
- Create: `src/realtime/clock-offset.ts`, `src/realtime/apply-event.ts`, `src/realtime/realtime-provider.tsx`, `src/realtime/post-game-store.ts`
- Modify: `src/App.tsx` (mount `RealtimeProvider` inside query provider), `src/components/layout.tsx` (announcement strip from `useAnnouncement()`)
- Test: `src/realtime/apply-event.test.ts`, `src/realtime/clock-offset.test.ts`, `src/realtime/realtime-provider.test.tsx`

**Interfaces:**
- Produces:
  - `clockOffset`: `recordServerTime(serverMs: number, receivedAtMs = Date.now()): void`, `serverNow(): number` (= `Date.now() + offset`), offset = latest sample.
  - `applyGameEvent(game: Game, ev: ServerEvent): { game: Game } | { refetch: true }` — pure. `MoveMade` with `version === game.version + 1n` ⇒ new game with move appended, `fen`, `clock`, `version`, `turnStartedAt = serverTime`, `deadlineAt` recomputed only if both sides have moved (`moves.length >= 2`): `serverTime + remaining ms of side to move`; any other version ⇒ `{refetch:true}` unless `version <= game.version` ⇒ `{ game }` unchanged (stale). `DrawOffered` ⇒ `drawOffer = by`. `DrawDeclined` ⇒ `drawOffer = COLOR_UNSPECIFIED`. `GameStarted`, `GameEnded` ⇒ `{refetch:true}`.
  - `RealtimeProvider` — when `useMe().me` exists: `RealtimeService.issueTicket` → `new WebSocket(\`\${location.protocol==="https:"?"wss":"ws"}://\${location.host}/ws?ticket=\${ticket}\`)`; parse `fromJson(ServerEventSchema, JSON.parse(data))`; backoff 1s, 2s, 5s, 10s, 15s (cap) with new ticket; close on guest/unmount. Per-topic last `seq`; gap (`seq > last+1`) or reconnect ⇒ `invalidateQueries` for every `getGame` query. Routes: `game:*` events → `queryClient.setQueryData` via `applyGameEvent` (or invalidate on refetch); `GameEnded`/`ProgressionUpdated` → `postGameStore.put(gameId, partial)` and invalidate `getMe`; `PointsChanged` → patch `getMe` points + toast "+N điểm"; `RewardGranted` toast "Bạn nhận được vật phẩm mới"; `RewardRevoked` toast; `OpponentPresence` → `useOpponentPresence(gameId): boolean | undefined` state; `Announcement` → `useAnnouncement(): string | undefined`. Every `serverTime` on events and `GetGame` responses calls `recordServerTime`.
  - `postGameStore`: `put(gameId: string, data: Partial<PostGame>)`, `get(gameId): PostGame | undefined`, `usePostGame(gameId)`; `PostGame = { whiteRatingDelta?: number; blackRatingDelta?: number; pointsAwarded?: bigint; xpGained?: bigint; level?: number; levelUp?: boolean; rankDelta?: number; tier?: RankTier; division?: number; grantedItemIds?: string[] }`; persisted to `sessionStorage` key `monarch.postgame`.
  - Query key helper: use connect-query `createConnectQueryKey({ schema: GameService.method.getGame, input: { gameId }, transport, cardinality: "finite" })` — check the installed connect-query version's exact signature.

- [ ] **Step 1: Write failing tests** — apply-event: next-version move appends and sets fen; same-version event returns unchanged game (RF 2); version+2 returns refetch (RF 2); before 2 moves `deadlineAt` stays unset. clock-offset: `recordServerTime(1_000_000, 940_000)` ⇒ with `Date.now()` mocked to 950_000, `serverNow() === 1_010_000` (RF 4). provider: with a fake `WebSocket` class on `globalThis`, a `MoveMade` frame updates cached `getGame` data; a frame with seq gap triggers a refetch of `getGame` (RF 1); the fake socket's `send` is never called.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + build — PASS.
- [ ] **Step 5: Commit** `feat(web): kết nối realtime, bù lệch đồng hồ, cập nhật cache ván`.

### Task 5: Board controller, promotion dialog, 2D board

**Files:**
- Modify: `package.json` (add `chess.js`)
- Create: `src/board/types.ts`, `src/board/use-board-controller.ts`, `src/board/promotion-dialog.tsx`, `src/board/board-2d.tsx`, `src/board/piece-names.ts`
- Test: `src/board/use-board-controller.test.ts`, `src/board/board-2d.test.tsx`

**Interfaces:**
- Consumes: `PieceCode`, `pieceImageUrl`, `useCatalogManifest`, `useBoardTheme` (Task 3).
- Produces:
  - `BoardViewProps = { pieces: Map<Square, PieceCode>; orientation: "white"|"black"; selected?: Square; legalTargets: Square[]; lastMove?: [Square, Square]; checkSquare?: Square; interactive: boolean; onSquareClick(sq: Square): void; theme: BoardTheme; whiteSet2d: string; blackSet2d: string; whiteSet3d: string; blackSet3d: string }` — both renderers take exactly this.
  - `useBoardController(opts: { fen: string; myColor?: "white"|"black"; canMove: boolean; onMove(uci: string): void }): { view: Omit<BoardViewProps,"theme"|"whiteSet2d"|"blackSet2d"|"whiteSet3d"|"blackSet3d">; pendingPromotion?: { from: Square; to: Square; color: "white"|"black" }; choosePromotion(p: "q"|"r"|"b"|"n"): void; cancelPromotion(): void; flip(): void }`. Click own piece ⇒ select + legal targets (chess.js `moves({square, verbose:true})`); click target ⇒ `onMove("e2e4")`; pawn to last rank ⇒ `pendingPromotion`, then `onMove("e7e8q")`. Clicking non-target clears or reselects. When `fen` prop changes, clear selection. Opponent's pieces never selectable; `canMove=false` ⇒ nothing selectable.
  - `lastMove` and `checkSquare` derived inside: last move passed via `opts.lastUci?: string`, check from chess.js `inCheck()` + king square.
  - `pieceLabel(code: PieceCode): string` — "Tốt trắng", "Mã đen", … (Tốt, Mã, Tượng, Xe, Hậu, Vua; trắng/đen).
  - `Board2D(props: BoardViewProps)` — `role="grid"` `aria-label="Bàn cờ"`, 64 `button`s with `aria-label` like `"e4, Mã trắng"` or `"e4, trống"`; arrow keys move focus, Enter = click. Coordinates on edges. Square ratio fill: width = `min(100%, available height)`.
  - `PromotionDialog({ color, set2d, onChoose, onCancel })`.

- [ ] **Step 1: Write failing tests** — controller: from start FEN as white, click e2 ⇒ legalTargets `["e3","e4"]`; click e4 ⇒ `onMove("e2e4")`; as black at start, clicking e2 selects nothing; FEN `8/P7/8/8/8/8/8/k6K w - - 0 1` click a7 → a8 ⇒ `pendingPromotion`, `choosePromotion("n")` ⇒ `onMove("a7a8n")`; new `fen` prop clears `selected`. Board2D: renders 64 buttons; button "e1, Vua trắng" exists at start; with orientation black the first grid cell is "h1".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + build — PASS.
- [ ] **Step 5: Commit** `feat(web): bộ điều khiển bàn cờ và bàn 2D`.

### Task 6: Game helpers (clock, labels, presets, permissions)

**Files:**
- Create: `src/game/clock.ts`, `src/game/labels.ts`, `src/game/presets.ts`, `src/game/permissions.ts`
- Test: `src/game/clock.test.ts`, `src/game/labels.test.ts`, `src/game/permissions.test.ts`

**Interfaces:**
- Produces:
  - `displayClock(game: Game, nowServerMs: number): { whiteMs: number; blackMs: number; running: "white"|"black"|null; firstMoveMsLeft?: number }` — unlimited (`initialSeconds===0 && incrementSeconds===0`) ⇒ both `Infinity`, running null. Not active ⇒ stored `clock`, running null. Active with `moves.length < 2` ⇒ stored values, running null, `firstMoveMsLeft = deadlineAt - now` if `deadlineAt` set (else from `turnStartedAt + 30000`). Active with ≥2 moves ⇒ side to move = `max(0, deadlineAt − now)`, other side stored value. Clamp ≥ 0.
  - `formatClock(ms: number): string` — `≥ 1h` "1:02:03", `≥ 10s` "4:05", `< 10s` "0:07.4" (tenths); `Infinity` ⇒ "∞".
  - `terminationLabel(t: Termination): string` — Vietnamese: chiếu hết, đầu hàng, hết giờ, bỏ cuộc (mất kết nối), hết nước đi (pat), lặp lại ba lần, luật 50 nước, không đủ quân chiếu hết, thỏa thuận hòa, ván bị huỷ, ván bị hủy kết quả.
  - `resultFor(game: Game, myColor?: Color): "win"|"loss"|"draw"|"aborted"|null`.
  - `PRESETS: { group: "Bullet"|"Blitz"|"Rapid"; initialSeconds: number; incrementSeconds: number; label: string }[]` (exact list in Global Constraints) and `UNLIMITED`.
  - `myColorIn(game: Game, userId: string): Color` (UNSPECIFIED if spectator); `canAbort(game, myColor)` = active/waiting and I have made no move (count plies of my color; waiting room creator may always abort); `canOfferDraw(game, myColor)` = active, ≥ 2 moves, `drawOffer !== myColor`; `canResign(game, myColor)` = active && ≥ 2 moves (before that, abort is offered instead).

- [ ] **Step 1: Write failing tests** — clock: active game, 4 moves, white to move, `deadlineAt` = now+65_000 ⇒ whiteMs 65_000, blackMs = stored, running "white"; 1 move ⇒ running null and `firstMoveMsLeft` from deadline; unlimited ⇒ `formatClock` "∞". `formatClock(7400) === "0:07.4"`, `formatClock(245000) === "4:05"`, `formatClock(3723000) === "1:02:03"`. permissions: black who has not moved can abort after white's first move; white after 1 own move cannot abort; draw offer blocked while `drawOffer === myColor`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(web): tiện ích đồng hồ, nhãn kết quả, quyền thao tác ván`.

### Task 7: Lobby, invite link, game page (milestone: 2D online game)

**Files:**
- Create: `src/pages/lobby.tsx`, `src/pages/join-room.tsx`, `src/game/game-page.tsx`, `src/game/player-bar.tsx`, `src/game/move-list.tsx`, `src/game/game-actions.tsx`, `src/game/result-dialog.tsx`, `src/game/replay-controls.tsx`, `src/game/use-game.ts`, `src/game/board-view.tsx`
- Modify: `src/router.tsx`
- Test: `src/pages/lobby.test.tsx`, `src/game/game-page.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–6 (`useMe`, `errorMessage`, `useToast`, `applyGameEvent` via provider, `serverNow`, `usePostGame`, `useOpponentPresence`, `useBoardController`, `Board2D`, `displayClock`, `formatClock`, `terminationLabel`, `PRESETS`, permissions).
- Produces:
  - `useGame(id: string): { game?: Game; isLoading: boolean; error?: unknown; makeMove(uci: string): void; pendingUci?: string }` — `useQuery(GameService.method.getGame, { gameId: id })`, records `serverTime`; `makeMove` sets optimistic `pendingUci`, calls `makeMove({ gameId, uci, expectedPly: game.moves.length })`; success ⇒ `setQueryData` with response game; error ⇒ clear pending, invalidate `getGame`, toast `errorMessage(err)`.
  - `BoardView({ game, myColor, controllerProps })` — chooses renderer; in this task always `Board2D`; Task 8 adds the switch. Theme/sets from `game.loadout` (`board`, `whitePieces2d`, …).
  - `GamePage` states per spec §6.9: waiting (code, button "Chép link mời" copying `${origin}/phong/${code}`, "Huỷ phòng"), active (player bars with name, rating from `GetPublicProfile` for opponent and `me.ratings` for self by `game.category`, clocks ticking every 100 ms via `requestAnimationFrame`/interval using `serverNow()`, presence badge "Mất kết nối", first-move countdown "Đi nước đầu: 23s", actions Xin hòa / Đầu hàng (confirm dialog) / Huỷ ván, incoming draw offer box Đồng ý / Từ chối), finished (`ResultDialog` with result text, `terminationLabel`, rating delta/points/XP/level up/rank from `usePostGame` when present, buttons "Về sảnh", "Xem lại"), replay (`ReplayControls` first/prev/next/last + click in `MoveList`; replays moves via chess.js to build FEN; board non-interactive). Unlimited games hide both clocks. Desktop ≥ 1024px: board left, side column right; mobile: bars above/below board, move list horizontal scroll, actions row at bottom.
  - Lobby: create-room card (preset grid by group + "Không giới hạn"; switch "Tính Elo" disabled and off when unlimited or `!me.emailVerified` with hint "Xác minh email để chơi ván tính Elo"; color radio Trắng/Đen/Ngẫu nhiên → `Color`), join card (code input → `joinRoom` → `/van/$id`), active game banner when `me.activeGameId` ("Bạn đang có ván dở" + "Quay lại"), three disabled "Sắp có" cards: Ghép trận, Xem ván live, Bảng xếp hạng.
  - `JoinRoomPage` (`/phong/$code`): calls `joinRoom({code})` once; success ⇒ replace-navigate `/van/$id`; error where the user is already the room's creator (check backend message/code in `backend-go/internal/game/room.go`) ⇒ fetch `me.activeGameId` and go there; other errors ⇒ message + link to `/`.

- [ ] **Step 1: Write failing tests** — lobby: choosing "3+2" + Tính Elo + Trắng calls `createRoom({timeControl:{initialSeconds:180,incrementSeconds:2}, rated:true, preferredColor:COLOR_WHITE})` and navigates to `/van/<id>`; unverified user sees rated switch disabled with the hint, and a `PermissionDenied` from `joinRoom` shows its message (RF 5). game page: active game where I am white and it is my turn — clicking e2 then e4 calls `makeMove({uci:"e2e4", expectedPly:0})`; when `makeMove` rejects with `Code.FailedPrecondition`, board returns to server FEN and a toast appears (RF 3); finished game shows "Chiếu hết" and "Xem lại"; waiting game shows the room code and "Chép link mời".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + build — PASS.
- [ ] **Step 5: Manual milestone check** on `make dev` (repo root): two browsers (one private window), register two accounts (verification mail at http://localhost:8025), create 1+0 rated room, join via link, play to checkmate (e.g. Fool's mate: f2f3, e7e5, g2g4, d8h4), see result; second game: draw offer → accept; third: resign; fourth: abort before first move; reload one tab mid-game and confirm board/clocks restore. Note any backend issue in spec §9.
- [ ] **Step 6: Commit** `feat(web): sảnh, link mời và trang ván đấu 2D`.

### Task 8: 3D board and 2D/3D switch

**Files:**
- Modify: `package.json` (add `three`, dev `@types/three`), `src/game/board-view.tsx`
- Create: `src/board/board-3d.tsx` (default export, loaded with `React.lazy`), `src/board/three/scene.ts`, `src/board/three/pieces.ts`, `src/board/three/geometry.ts`, `src/board/board-switch.tsx`, `src/board/use-board-mode.ts`
- Test: `src/board/three/geometry.test.ts`, `src/board/use-board-mode.test.ts`

**Interfaces:**
- Consumes: `BoardViewProps` (Task 5), `pieceModel`, `useCatalogManifest` (Task 3).
- Produces:
  - `squareToWorld(sq: Square): { x: number; z: number }` — square size 1, board centered at origin, a1 at `(-3.5, 3.5)` (white side +z), h8 at `(3.5, -3.5)`; `worldToSquare(x, z): Square | undefined`.
  - `fitScale(box: { min: Vec3; max: Vec3 }): { scale: number; yOffset: number }` — scale so footprint ≤ 0.8 of a square (never upscale above 1.25); `yOffset = -min.y * scale` so the base sits on the board.
  - `Board3D(props: BoardViewProps)` — `WebGLRenderer` in a resizing container; board meshes from `theme` (64 squares light/dark, frame, trim); pieces cloned from GLB nodes named by `nodes[code]` (GLTFLoader, cache per URL); camera behind the player's side (orientation), `OrbitControls` with `minPolarAngle 0.35`, `maxPolarAngle 1.2`, zoom limited, no pan; raycast pointer → `worldToSquare` → `onSquareClick`; highlights (selected, legal dots, last move, check) as flat overlays; 150 ms slide animation optional. Dispose renderer/geometries on unmount.
  - `useBoardMode(): { mode: "2d"|"3d"; setMode(m): void; webgl: boolean }` — `localStorage["monarch.boardMode"]`; default `"3d"` when `matchMedia("(min-width: 768px)").matches` and WebGL available, else `"2d"`; no WebGL ⇒ always `"2d"` and switch hidden.
  - `BoardSwitch` — segmented control "2D | 3D" shown on game page and collection preview.

- [ ] **Step 1: Write failing tests** — `squareToWorld("a1")` = `{x:-3.5,z:3.5}`, `worldToSquare(3.4,-3.6) === "h8"`, `worldToSquare(5,0) === undefined`; `fitScale({min:{x:-0.5,y:-0.1,z:-0.5},max:{x:0.5,y:1,z:0.5}})` ⇒ scale 0.8, yOffset 0.08; `useBoardMode` with wide viewport + WebGL stub ⇒ "3d", narrow ⇒ "2d", stored "2d" wins, no WebGL ⇒ "2d".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Confirm in the build output that three.js is in a separate chunk (not in the entry chunk).
- [ ] **Step 4: Run** tests + build — PASS. Manual: play several moves in 3D on `make dev`, switch mid-game, check a phone-width viewport.
- [ ] **Step 5: Commit** `feat(web): bàn cờ 3D và nút chuyển 2D/3D`.

### Task 9: Profile, public profile, history

**Files:**
- Create: `src/pages/profile.tsx`, `src/pages/public-profile.tsx`, `src/pages/history.tsx`, `src/components/avatar.tsx`, `src/components/rank-badge.tsx`, `src/game/game-row.tsx`
- Modify: `src/router.tsx`
- Test: `src/pages/profile.test.tsx`, `src/pages/history.test.tsx`

**Interfaces:**
- Consumes: `useMe`, `errorMessage`, `terminationLabel`, `resultFor`, `formatClock` presets labels.
- Produces:
  - `Avatar({ value, size })` — values `pawn knight bishop rook queen king` (lucide chess icons or 2D default piece images); unknown ⇒ pawn.
  - `RankBadge({ rank: SeasonRank })` — tier names Tốt, Mã, Tượng, Xe, Hậu, Vua + division + points.
  - Profile: edit display name + avatar picker (`updateProfile`), email + verified state, points, level + XP bar (`xpIntoLevel / xpForNextLevel`), Elo for Bullet/Blitz/Rapid (`ratings`), season ranks + season dates (`SeasonService.getCurrentSeason`), sessions list with revoke (`listSessions`, `revokeSession`; current session marked "Phiên này", not revocable), point history table (`getPointHistory`, paged 20).
  - Public profile: `getPublicProfile({userId})` → name, avatar, ratings, games played, level, season ranks.
  - History: `listMyGames({ page: { page, pageSize: 20 } })` rows: opponent (link `/nguoi-choi/$id`), my color, time control label, result (Thắng/Thua/Hòa/Huỷ), termination, date → row click `/van/$id`; pager.

- [ ] **Step 1: Write failing tests** — profile renders level 3 and "Blitz 1250" from mocked `getMe`; saving name calls `updateProfile({displayName:"Bình", avatar:"queen"})`; history renders a finished game row "Thắng" + "Chiếu hết" and clicking navigates to `/van/<id>`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + build — PASS.
- [ ] **Step 5: Commit** `feat(web): hồ sơ, hồ sơ công khai, lịch sử ván`.

### Task 10: Shop and collection

**Files:**
- Create: `src/pages/shop.tsx`, `src/pages/collection.tsx`, `src/catalog/item-preview.tsx`
- Modify: `src/router.tsx`
- Test: `src/pages/shop.test.tsx`, `src/pages/collection.test.tsx`

**Interfaces:**
- Consumes: `useCatalogManifest`, `pieceImageUrl`, `useBoardTheme`, `useMe`, `Board2D`/`BoardView` + `BoardSwitch` (preview), `errorMessage`.
- Produces:
  - `ItemPreview({ item: CatalogItem })` — 2D: white king + black queen images; board: 2×2 swatch of light/dark with frame border; 3D: generic chess icon (live 3D only in collection preview).
  - Shop: tabs Quân 3D / Quân 2D / Bàn (`CatalogKind`), cards sorted by `sortOrder`, hide `enabled=false`; state badge "Đã có" (`owned`), "Chỉ nhận qua phần thưởng" (`rewardOnly`, no buy button), else price + "Mua" → confirm dialog "Mua <name> với <price> điểm?" → `buy({itemId})` → invalidate `listCatalog` and `getMe`, toast. Guest clicking Mua ⇒ `/dang-nhap?next=/cua-hang`. Not enough points ⇒ button disabled "Không đủ điểm".
  - Collection: owned items (`listCatalog` with `owned`) by group, current loadout highlighted, click ⇒ `setLoadout({ loadout: {...me.loadout, <field>: id} })` → invalidate `getMe`; preview board (start position) using the selected loadout and `BoardSwitch`.

- [ ] **Step 1: Write failing tests** — shop: reward-only item shows "Chỉ nhận qua phần thưởng" and no "Mua"; buying item price 10 with 120 points calls `buy({itemId})` after confirm; collection: clicking an owned 2D set calls `setLoadout` with only `pieces2d` changed.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + build — PASS.
- [ ] **Step 5: Commit** `feat(web): cửa hàng và bộ sưu tập, chọn loadout`.

### Task 11: Production build wiring and final verification

**Files:**
- Modify: `deploy/docker/proxy.Dockerfile` (frontend stage: `COPY assets/ /src/assets/` and `COPY backend-go/db/assetseed/catalog.json /src/backend-go/db/assetseed/catalog.json` before the build, matching the plugin's `repoRoot`), `docs/superpowers/plans/2026-11-27-web-player-app-handover.md` (status), spec §9 (backend asks found during work)

- [ ] **Step 1:** Read `proxy.Dockerfile`; add the two COPY lines so `pnpm -r build` inside the image sees `../../../assets` relative to `apps/web`.
- [ ] **Step 2:** Run `docker build -f deploy/docker/proxy.Dockerfile .` from repo root — expect success and `/srv/web/catalog-assets/manifest.json` present (`docker run --rm <img> ls /srv/web/catalog-assets`).
- [ ] **Step 3:** Run in `frontend/`: `pnpm -r build`, `pnpm -r test`, `pnpm lint` — all PASS. Run `make test` at repo root — PASS.
- [ ] **Step 4:** Full manual run on `make dev` per Task 7 Step 5, in both 2D and 3D, and at 375 px width; plus shop buy → collection select → new game shows the new loadout.
- [ ] **Step 5: Commit** `chore(web): build production kèm asset catalog; cập nhật bàn giao`.
