# Bàn giao: nối app người chơi vào API giai đoạn 3 (web-community)

> Cập nhật 2026-11-27 (phiên thứ hai): **đã xong cả 11 task**. Mỗi task qua review của Opus, cả nhánh qua một lượt review cuối, và đã chơi thử trên stack Docker riêng. Chưa push, chưa merge (phiên gốc sẽ merge vào `develop`).

## Vị trí
- Worktree `.claude/worktrees/web-community-b4597c`, branch `feature/quandh/web_community`, tách từ `develop` @ `8e5a8eb`. HEAD: xem `git log -1` (commit tài liệu này nằm trên `da35f13`).
- Kế hoạch (chủ dự án đã duyệt, theo mặc định): [`2026-11-27-web-community.md`](2026-11-27-web-community.md). Mục "Trả lời của chủ dự án" ở cuối kế hoạch ghi các câu trả lời về điều hướng, quyền báo cáo và thẻ xếp hạng ở sảnh.
- Cách làm: subagent-driven development, Sonnet viết code từng task, Opus review từng task (spec rồi chất lượng), vòng sửa giao lại đúng implementer, sau đó Opus re-review phạm vi hẹp. Phiên thứ hai không có skill `superpowers:subagent-driven-development` trên máy nên chạy tay đúng quy trình đó từ ledger trong `.superpowers/sdd/2026-11-27-web-community/` (thư mục bị git-ignore; ledger chép ở phụ lục).
- Không push `openai`; push `origin` và merge `develop` phải hỏi chủ dự án. Không sửa `frontend/apps/admin/**`.

## Các task
| Task | Nội dung | Commit | Review |
|---|---|---|---|
| 1 | Backend `Game.outcome` (Elo, điểm, XP, rank đã lưu), đọc từ các bảng sẵn có, không migration | `79dbbc0` | sạch ngay lượt đầu |
| 2 | Backend `GetPublicProfile` điền `ratings` (mặc định 1200) và `games_played` | `bf82ecd` | sạch ngay lượt đầu |
| 3 | Socket khách theo nhu cầu, `useConnectionId`, `useServerEvent`; `Hello.guest` khi đang đăng nhập ⇒ mất phiên; tách `src/realtime/socket.ts` | `7b54b31`, `a334625` | 1 vòng sửa |
| 4 | Banner và bảo trì (`src/system/*`), khoá Tạo phòng/Vào phòng khi bảo trì, menu avatar đóng bằng Escape/bấm ngoài | `e4a5b66`, `e7ac887` | 1 vòng sửa |
| 5 | Ghép trận (`src/matchmaking/*`), chỉ báo ở thanh trên, tự chuyển vào ván | `eef5ac0`, `351a97a` | 1 vòng sửa |
| 6 | Bảng xếp hạng `/bang-xep-hang` (Elo / rank mùa × Bullet/Blitz/Rapid, URL giữ trạng thái), `Tabs` dùng chung, cửa hàng dùng `Tabs`, `LeaderboardPreview` ở sảnh, `/nguoi-choi/$id` công khai, điều hướng mới | `455c31d`, `112b9fc` | sạch ngay lượt đầu |
| 7 | Chế độ khán giả trên `/van/$id` (cả khách): `useWatchGame`, `SpectatorPanel`, "Không tìm thấy ván" | `b643a9a`, `6cc9afa`, `2a6eb45` | 2 vòng sửa |
| 8 | Trang `/xem` + `LivePreview` ở sảnh, xoá hẳn "Sắp có", link khách ở trang đăng nhập; kẹp `trang` của bảng xếp hạng, test thứ tự điều hướng | `8c5dc38` | sạch ngay lượt đầu |
| 9 | Báo cáo người chơi (`src/report/*`) từ hồ sơ công khai và thanh đối thủ; `Dialog` bẫy focus | `e33b242`, `57d6095`, `6f01cc6` | 1 vòng sửa + chỉnh test |
| 10 | Màn kết quả, lịch sử, khán giả, hồ sơ đọc `Game.outcome` (`resultFigures`) | `59423c4` | sạch ngay lượt đầu |
| Review cả nhánh | 3 việc FIX-NOW: trang `/xem` kẹt ở trang rỗng khi danh sách co lại; `seen` của MatchWatcher theo user; invalidate GetMe sau khi xoá hàng đợi | `da35f13` | re-review hẹp |
| 11 | Kiểm thử, chơi thử, tài liệu | commit tài liệu này | — |

## Phán quyết đã ghi
- **Task 3:** bỏ qua bước RED chỉ là lỗi quy trình. Việc tách `socket.ts` phải kèm test vòng đời.
- **Task 4 (lỗi trong kế hoạch):** backend còn phát `Announcement` chỉ có message trên topic `system` (`progression/rollover.go:225`). Chỉ `Announcement` có `maintenance=true` hoặc `banner` khác rỗng mới là snapshot của Controller; loại còn lại invalidate `GetSystemStatus` ngay và sau 6 giây, kèm toast nếu là thông điệp khác. `refetchInterval: 30_000`.
- **Task 5:** socket kết nối lại thì invalidate `GetMe`; giữ `joinedAt` cũ khi lệch < 1500 ms.
- **Task 6:** dồn hai minor (kẹp `trang`, test thứ tự điều hướng) sang Task 8 vì Task 8 sửa điều hướng.
- **Task 7:**
  - watch/unwatch đi qua một chuỗi promise theo (ván, kết nối), trạng thái trong `WeakMap` theo transport, unwatch hoãn để StrictMode không bỏ đăng ký người xem đã đăng nhập;
  - trang ván chờ GetMe xong mới hiện UI người chơi;
  - `useMe` dùng `retryOnMount: false`: một GetMe lỗi không còn bị gọi lại liên tục mỗi khi có observer mới mount (trước đó đo được 411 lần trong 600 ms). Login/đăng ký/xác minh dùng `invalidateQueries()`, đăng xuất dùng `resetQueries`, `requireAuth`/`useRefetchMe` dùng `fetchQuery`, nên vẫn làm mới đúng.
- **Task 9:**
  - `Dialog` giữ ngăn xếp hộp thoại đang mở, chỉ hộp trên cùng xử lý Tab/Escape/focus;
  - có chốt `focusin` cho nhóm radio;
  - `data-autofocus` dùng cho hộp xác nhận đầu hàng, để focus vào "Tiếp tục chơi" thay vì nút không hoàn tác được;
  - hồ sơ công khai dùng `isGuest`;
  - controller tự chỉnh 2 test (phạm vi thanh đối thủ; nút mở bị gỡ khi hộp đang mở) và fallback focus.

## Đã kiểm tra
- `make gen` không làm đổi file nào.
- `make test`, `pnpm -r typecheck`, `pnpm lint`, `pnpm --filter @monarch/web build` đều qua (chi tiết ở mục "Kết quả lệnh cuối").
- **Chơi thử trên stack riêng** `docker compose -p monarch-wc -f deploy/compose.dev.yaml -f <override>`:
  - Override đổi port: Postgres 15432, Redis 16379, Mailpit 11025/18025, API 18080/19090 (dùng `ports: !override`).
  - `PUBLIC_ORIGINS` gồm `localhost`, `127.0.0.1` và `[::1]` ở cổng 15173. Web chạy bằng vite trên host: `VITE_API_PROXY=http://localhost:18080 vite --port 15173`.
  - Hai phiên cookie là `localhost` và `127.0.0.1`; khách là `[::1]`.
  - Tài khoản test tạo bằng `Register`, sau đó đặt `email_verified_at` trực tiếp trong DB của stack riêng.
  - Không đụng `monarch-dev`.
  - Kết quả: tất cả đều qua.
    - Khách:
      - `/xem` hiện cả danh sách lẫn trạng thái rỗng;
      - `/bang-xep-hang` hiện trạng thái rỗng;
      - trang đăng nhập có link cho khách.
    - Ghép trận 3+0 và 5+0:
      - một người đã sang cửa hàng thì chỉ báo "Đang tìm trận" vẫn hiện;
      - cả hai được đưa vào cùng một ván;
      - nút Báo cáo chỉ có trên thanh đối thủ.
    - Khách xem ván:
      - thấy "Đang xem trực tiếp" và nước đi tới ngay;
      - tải lại vẫn xem tiếp;
      - hết ván thấy "Đen thắng · chiếu hết" và Elo ±20 hai bên.
    - Số liệu sau khi tải lại trang ván:
      - người thắng thấy Elo +20, Điểm +10, XP +30, Hạng mùa +20 (Tốt);
      - người thua thấy Elo −20, XP +10.
    - Lịch sử, bảng xếp hạng, hồ sơ:
      - lịch sử hiện +20;
      - bảng xếp hạng mùa có cả hai người;
      - hồ sơ công khai hiện Elo theo thể thức và "Số ván: 1".
    - Báo cáo:
      - từ hồ sơ và từ trang ván, bộ đếm "24/1000";
      - gửi xong có toast thành công.
    - Bảo trì và banner:
      - bật bảo trì khi đang chờ thì hàng đợi bị huỷ, dải bảo trì có thông điệp, các nút bị khoá; trễ khoảng 5–10 giây do cache cài đặt phía server;
      - tắt thì dải mất;
      - banner hiện.
    - Khách mở `/van/<id không có>` thấy "Không tìm thấy ván này…" và link `/xem`.
  - Bẫy gặp khi chơi thử:
    - ván bị huỷ nếu không ai đi nước đầu trong 30 giây (luật server);
    - cùng một cặp vừa gặp nhau thì bị chặn ghép lại một lúc (khoá `mm:pair:<a>:<b>` trong Redis, tính năng backend), muốn ghép ngay thì xoá khoá đó;
    - công cụ trình duyệt chỉ click được ở tab đang hiện.

## Ghi chú khi merge vào `develop` (b7d7860)
`git merge-tree --write-tree HEAD develop` báo 3 file xung đột. Phần còn lại tự merge được, kể cả `board-view.tsx`. develop không đổi gì trong `backend-go`/`proto`.
1. `frontend/apps/web/src/components/layout.tsx`:
   - Giữ `className="app-shell …"` của develop, và giữ `<SystemEvents />`, `<MatchWatcher />` của nhánh này ngay sau nó.
   - Ở dải banner, dùng `<div ref={bannersRef} className="app-banners">` với `<SystemBanner />`.
   - Bỏ khối `{announcement && …}` của develop vì `useAnnouncement` đã bị xoá ở Task 4.
2. `frontend/apps/web/src/game/game-page.tsx`:
   - Hunk 1: giữ cả `useRoomFullscreen()` lẫn `useMe()` (có `isLoading`, `isGuest`), `useWatchGame`, `isNotFound`. Mọi hook phải đứng trước các lệnh return sớm.
   - Hunk 2: dùng `</aside>` của develop và **giữ điều kiện `myColor !== Color.UNSPECIFIED`** cho `ResultDialog`. Bỏ điều kiện này thì khách và khán giả thấy hộp kết quả của người chơi, và test Task 7 hỏng.
3. `frontend/apps/web/src/game/game-page.test.tsx`: giữ cả hai khối test, khối khán giả của nhánh này trước, test toàn màn hình của develop sau.
- `BoardView` của develop gọi `useMe()` và `useRoomDisplay("")` cho khách. Khi đó `listCatalog` bị tắt và picker không hiện, nên khách vẫn xem được. Với `retryOnMount: false`, observer `useMe` thêm vào không gây vòng lặp.
- Sau khi gỡ xung đột: `pnpm --filter @monarch/web test && pnpm --filter @monarch/web typecheck && pnpm lint`.
- Phối hợp với phase4-admin: nhánh này thêm `Game.outcome = 21` và `message GameOutcome` trong `common.proto`, không có migration. Nếu file sinh ra xung đột thì chạy lại `make gen`.

## Còn tồn đọng (review cả nhánh xếp loại "để sau")
- **Backend (T1, T2):**
  - thiếu test cho ván hòa và ván bị annul trong `loadOutcomes`;
  - comment proto nên ghi rõ các trường rank bằng 0 khi rank mùa không đổi;
  - `results_test.go:132` nên dùng `proto.Equal`;
  - vòng lặp `byID` thừa ở `results.go:44-47`;
  - `games_played` chưa có test cho ván giao hữu được đếm và ván huỷ không được đếm;
  - chưa assert hồ sơ người thua.
- **Realtime (T3):**
  - test connection-id nên dùng fake timers;
  - fallback `onAuthLost` mặc định với `Hello.guest` chưa có test;
  - JSDoc `onEvent` trong `socket.ts` tự mâu thuẫn.
- **Hệ thống (T4):**
  - banner A → "" → A vẫn bị ẩn trong phiên tab;
  - chưa test việc ẩn banner còn giữ sau khi remount;
  - các test khác thiếu stub `SystemService` mặc định;
  - menu avatar nên dùng `pointerdown` và trả focus khi Escape.
- **Ghép trận (T5):**
  - toast bảo trì đọc giá trị lúc render;
  - lỗi rời hàng từ chỉ báo bị nuốt, `pending` không dùng chung;
  - kiểu `QueueInfo` khai báo hai lần;
  - luật "đang chờ → có ván mới" cũng toast với ván không phải ghép trận;
  - còn thiếu vài test (khoá nút, lỗi `JoinQueue`, toast tìm được trận);
  - nhánh `QueueStatus{in_queue:false}` trong `match-watcher.tsx` đã invalidate GetMe nhưng chưa có test riêng.
- **Bảng xếp hạng (T6):**
  - chưa test `LeaderboardPreview`, trạng thái lỗi và bấm pager;
  - `trang=2` khi có ít hơn 51 người xếp hạng vẫn hiện trang rỗng (do URL, hiếm gặp).
- **Khán giả (T7):**
  - `useWatchGame` giả định mỗi (ván, kết nối) chỉ có một hook;
  - GetMe đầu tiên lỗi không phải 401 trên trang công khai thì người chơi thấy bàn đứng yên, không có socket, cho tới khi focus lại hoặc kết nối lại;
  - khán giả đã đăng nhập vẫn có nút "Về sảnh".
- **Ván live (T8):**
  - `live-preview` import từ `pages/live`, nên tách sang `components/live-games.tsx`;
  - transport của `lobby.test` thiếu `listLiveGames`;
  - phân trang chưa dùng `keepPreviousData`.
- **Báo cáo và Dialog (T9):**
  - chiều Tab mà chốt `focusin` nhớ có thể đã cũ;
  - chưa test báo cáo sau khi ván đã kết thúc;
  - bẫy focus bỏ qua `tabindex` dương và `display:none`.
- **Kết quả (T10):**
  - `resultFigures` coi UNSPECIFIED là đen (hiện không ai gọi như vậy);
  - nên tách `resultFigures`/`signed` sang `game/result-figures.ts`;
  - test lịch sử thiếu ca thua và màu;
  - chưa test khi outcome và kho sự kiện lệch nhau;
  - test hồ sơ công khai bị trùng.
- **Ngoài phạm vi:** `levelUp` và đồ thưởng sau ván vẫn mất khi tải lại, vì backend chưa lưu.

## Kết quả lệnh cuối
Trên `da35f13` (2026-11-27):
- `make gen`: không đổi file nào.
- `make test`: exit 0. Đối chiếu 98 mục catalog; Go 27 package `ok`; web 38 file / 257 test; admin 1; api 3.
- `cd frontend && pnpm -r typecheck`: exit 0. `pnpm lint`: exit 0, Prettier sạch. `pnpm --filter @monarch/web build`: exit 0.

---

## Phụ lục: ledger `progress.md`
# SDD ledger — plan: docs/superpowers/plans/2026-11-27-web-community.md

Spec: docs/superpowers/specs/2026-11-27-web-player-app-design.md (+ phase-3 plan/followups). Owner approved plan with defaults 2026-11-27.

## Pre-flight scan
| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1 → T7, T10 | `Game.outcome` (TS `outcome.progressionReady` etc.) | consistent |
| T2 → T7, T10 | `PublicProfile.ratings/gamesPlayed` | consistent |
| T3 → T4, T5, T7 | `useServerEvent`, `useConnectionId`, `useGuestRealtime` | consistent |
| T3 ↔ T4 | both edit realtime-provider; T4 removes `useAnnouncement` | sequential, ok |
| T4 → T5 | `useMaintenance` | consistent |
| T4,T5,T6,T8 | all edit layout.tsx | sequential; nav order fixed by owner answer 1 (written into T6/T8 text) |
| T6 ↔ T9 | T6 makes `/nguoi-choi/$id` public; T9 guest report → login redirect | consistent |
| T7 ↔ T8 | T7 not-found link to `/`, T8 repoints to `/xem` | consistent (explicit) |
| T7 ↔ T9, T10 | game-page / spectator-panel edited again | sequential ok |
| T1 self | tests vs code: outcome nil for active/aborted; casual delta 0 | ok |
| T2 self | helper shared with me() | ok |
| T3..T10 self | tests match interfaces | ok |
| T11 self | private stack, no monarch-dev | ok |
No conflicts requiring rulings.

## Progress
Task 1: dispatched (base b345bf3, implementer acfe7777c19004a0e, sonnet)
Task 1: complete (commits b345bf3..79dbbc0, review clean)
  Parked minors (final wave): no draw/annulled test; proto comment should say rank fields zero when no season-rank change; results_test.go:132 use proto.Equal; results.go:44-47 redundant loop.
Task 2: dispatched (base 79dbbc0, implementer ae6457ab5d44ca83c, sonnet)
Task 2: complete (commits 79dbbc0..bf82ecd, review clean)
  Parked minors (final wave): test casual counts / aborted not counted in games_played; dup want slice; assert loser profile too.
Task 3: dispatched (base bf82ecd, implementer a7e0e1d72999faf7c, sonnet)
Task 3: review — spec ❌ (brief-mandated split to realtime/socket.ts skipped at 392 lines; no RED run). Entering fix loop for the split.
  Ruling: RED-skip is process only, cannot be retrofitted — noted, implementers reminded. Split refactor must carry covering tests for demand→0 with provider mounted, StrictMode single socket, guest→login switch (reviewer minor #1 reused as the split's safety net).
Task 3: minor (deferred): fake timers for backoff wait in connection-id test; default onAuthLost fallback untested for Hello.guest; cleanup update() writes stale owner.
Task 3: fix round 1/5 (2 addressed, 0 open — socket.ts split + covering tests; commits 7b54b31..a334625)
Task 3: complete (commits bf82ecd..a334625, review clean)
Task 3: minor (deferred): socket.ts onEvent JSDoc self-contradictory wording.
Task 4: dispatched (base a334625, implementer a7034615e60beac8d, sonnet)
Task 4: review — Needs fixes. Important (plan-mandated): rollover.go:225 sends message-only Announcement ("Mùa X đã bắt đầu.") on system topic; brief's "every Announcement is a full snapshot" wipes maintenance/banner and drops the season message.
  Ruling: Announcement with maintenance=true or banner!="" is a Controller snapshot → cancelQueries + setQueryData. Otherwise ambiguous (Controller turning things off, or another publisher's message) → do not apply optimistically; invalidate GetSystemStatus now and once more after 6 s (server settings cache up to 5 s for CLI changes); if message non-empty, cached maintenance was false and message !== cached maintenanceMessage → info toast with the message. — Why: server state stays authoritative, season notice restored. — Cost if wrong: ≤6 s lag clearing maintenance on "off".
  Ruling: fold reviewer minors 1 (stale fetch race, covered by cancelQueries), 2 (refetchInterval 30 s to honor "cũ tối đa 30 giây"), 3 (alert punctuation) into this round — same 40 lines, user-facing.
Task 4: minor (deferred): banner A→""→A stays dismissed; no remount dismissal test; weak provider assertion (adapt in fix); missing default SystemService stub in other tests; avatar menu pointerdown + focus return on Escape.
Task 4: fix round 1/5 (4 addressed, 0 open — announcement snapshot ruling + folded minors; commits e4a5b66..e7ac887)
Task 4: complete (commits a334625..e7ac887, review clean)
Task 4: minor (deferred): toast condition should be cached?.maintenance === false (not !cached?.maintenance); clear pending 6 s timers when a path-a snapshot arrives.
Task 5: dispatched (base e7ac887, implementer a42d429c4690a6c27, sonnet)
Task 5: review — Needs fixes. Important: queue state never re-read from GetMe after socket reconnect (Review Focus 1); offline-drop/lost MatchFound leaves "Đang tìm trận" forever.
  Ruling: fold minors 1 (optimistic join write can resurrect a cleared queue → invalidate GetMe after write), 2 (waiting clock steps back: keep cached joinedAt when same pool and |Δ|<1500 ms), 5 (module-level poolSize reset on user change), 8 (MatchmakingCard full row width) — same files, user-visible.
Task 5: minor (deferred): maintenance toast reads render-time value; indicator leave error swallowed / pending not shared / stale join error; label() for non-whole minutes + QueueInfo type restated; test gaps (activeGameId/maintenance disable, JoinQueue error, match toast assert, lobby test helper).
Task 5: fix round 1/5 (5 addressed, 0 open — reconnect refetch + folded minors; commits eef5ac0..351a97a)
Task 5: complete (commits e7ac887..351a97a, review clean)
Task 5: minor (deferred): match-watcher `seen` not reset on user change (spurious toast for next user with active game); cancelQueries(me) in queue-clearing branch; queued→activeGame rule toasts for non-matchmaking games.
Task 6: dispatched (base 351a97a, implementer a0e3f7dd8f8eabeef, sonnet)
Task 6: STOPPED by owner request mid-implementation; WIP commit 455c31d (tabs.tsx + tabs.test.tsx + leaderboard.test.tsx RED). Handover: docs/superpowers/plans/2026-11-27-web-community-handover.md

## Resumed 2026-11-27 (new session, controller Opus 5.5; skill not installed on this machine — same SDD process run manually from this ledger)
Task 6: resumed (base 455c31d)
Task 6: dispatched resume (base 455c31d, implementer a283de1fa29f09634, sonnet)
Task 6: implementer DONE_WITH_CONCERNS (commits 455c31d..112b9fc); review dispatched
Task 6: complete (commits 351a97a..112b9fc, review clean — Approved)
  Ruling: fold minors 1 (trang past end shows wrong empty msg → clamp trang to ceil(100/50) in validateSearch, name LEADERBOARD_MAX) and 3-nav (layout test asserting desktop + phone-bar order) into Task 8, which edits layout nav anyway.
Task 6: minor (deferred): no LeaderboardPreview test; leaderboard error state + pager click untested.
Task 7: dispatched (base 112b9fc, implementer a6bcd341c5c370161, sonnet)
Task 7: implementer DONE w/ deviations (commits 112b9fc..b643a9a); review dispatched
Task 7: review — Needs fixes. Important: (1) watch/unwatch not serialized across effect runs → logged-in spectator unwatched under StrictMode; (2) player-only UI (GameActions/ResultDialog) flashes for guests while GetMe loads; (3) player test doesn't assert no WatchGame.
  Ruling: fold minors M1 (NaN → same format as 0), M2 (failed GetMe must not turn a seated player into spectator; use isGuest), M3, M4 — same files. Review saved: task-7-review-1.md
Task 7: minor (deferred): logged-in spectators keep "Về sảnh" button (declared, fine).
Task 7: fix round 1/5 (7 addressed per implementer — commits b643a9a..6cc9afa; sawGuest latch flagged); scoped re-review dispatched
Task 7: re-review — findings remain open: new Important N1 (GetMe refetch loop on non-401 failure). Ruling: retryOnMount:false in useMe, drop sawGuest latch, bounded-count test; fold F1 per-key ordering, F2 WeakMap by transport, F3 dead alert assert. Saved task-7-review-2.md
Task 7: fix round 2/5 (N1+F1-F3 per implementer — commits 6cc9afa..2a6eb45); scoped re-review dispatched
Task 7: complete (commits 112b9fc..2a6eb45, re-review clean after 2 fix rounds)
Task 7: minor (deferred): useWatchGame assumes one hook instance per (game, connection); non-401 first GetMe failure on unguarded page recovers only on focus/reconnect/invalidate (retryOnMount:false trade-off); logged-in spectators keep "Về sảnh".
  Merge note: develop's BoardView calls useMe() — with retryOnMount:false that's fine for guests.
Task 8: dispatched (base 2a6eb45, implementer a05851ee7f0ec3700, sonnet)
Task 8: implementer DONE (commits 2a6eb45..8c5dc38); review dispatched
Task 8: complete (commits 2a6eb45..8c5dc38, review clean — Approved)
Task 8: minor (deferred → final wave): live page not clamped when total shrinks (false empty msg + "Trang 3/2"); live-preview imports from pages/live + duplicated list block → components/live-games.tsx; lobby.test transport lacks listLiveGames; keepPreviousData on paging.
Task 9: dispatched (base 8c5dc38, implementer a37469cc0ae0131d8, sonnet)
Task 9: implementer DONE (commits 8c5dc38..e33b242); review dispatched
Task 9: review — Needs fixes. Important: (1) stacked dialogs fight over Tab/Escape (report dialog + ResultDialog when game ends mid-report); (2) Shift+Tab leaks out via radio group; (3) resign confirm now autofocuses the irreversible button.
  Ruling: fold minors M1 (opener.isConnected), M2 (isGuest on profile), M3 (scope seated test), M4 (profile submit test). Saved task-9-review-1.md
Task 9: minor (deferred): finished-game report path untested; positive tabindex / display:none ignored by trap.
Task 9: fix round 1/5 (7 addressed per implementer — commits e33b242..57d6095); scoped re-review dispatched
Task 9: re-review — I1-I3, M1, M2, M4 ADDRESSED; M3 NOT ADDRESSED (seated test scoped to shared parent). New minors: M1 test didn't exercise isConnected (opener was body); focusin no-control fallback; nesting assumption undocumented.
  Controller fixed directly (test-only + 2-line dialog change; verified M1 test RED with old code, GREEN now; web 249 tests, typecheck, lint pass): commit below.
Task 9: complete (commits 8c5dc38..6f01cc6, review clean after fix round + controller touch-up)
Task 9: minor (deferred): stale Tab direction in focusin guard; finished-game report path untested; positive tabindex/display:none ignored.
Task 10: dispatched (base 6f01cc6, implementer a4ba6d40311b470da, sonnet)
Task 10: implementer DONE (commits 6f01cc6..59423c4); review dispatched
Task 10: complete (commits 6f01cc6..59423c4, review clean — Approved)
Task 10: minor (deferred → final wave): resultFigures falls through to black for UNSPECIFIED; fallback rank points 0 = unknown; move resultFigures/signed to game/result-figures.ts; history test lacks loss case + colour class; no outcome-vs-store conflict test; duplicate profile tests.
Task 11: started (controller): Go tests pass; private stack monarch-wc up (api 18080, pg 15432, redis 16379, mailpit 18025), web vite on host :15173; browser smoke in progress.
Task 11 smoke (private stack monarch-wc; web vite on host :15173 with origins localhost / 127.0.0.1 / [::1]) — all PASS:
  - guest /xem empty state + list; guest /bang-xep-hang (empty states); login page guest links
  - matchmaking: Chi queued then went to /cua-hang (top-bar indicator "Đang tìm trận"), Bình queued → both landed in the same game; report button only on opponent bar
  - first-move timeout aborts (server rule); rematch cooldown blocks same pair (backend feature mm:pair key) — cleared in test redis to continue
  - guest spectator on [::1]: "Đang xem trực tiếp", moves arrive live, reload keeps watching, end shows "Đen thắng · chiếu hết" + both Elo deltas
  - result dialog after reload: Elo +20, Điểm +10, XP +30, Hạng mùa +20 (Tốt); loser: Elo -20, XP +10; history shows +20; season leaderboard lists both; guest public profile shows Elo per category + "Số ván: 1" + Báo cáo
  - report from profile (Bình→Chi) and from game page (Chi→Bình, details counter 24/1000) → success toast
  - maintenance on while queued → queue cleared, alert with message, lobby buttons locked (≈5–10 s lag from server settings cache); off → strip gone; banner shown
  - guest /van/<missing id> → not-found message + "Xem các ván đang diễn ra"
Final whole-branch review: dispatched (opus)
Final whole-branch review: Ready to merge after FIX-NOW (3 items, saved final-fixnow.md). No Critical/Important code defects. Merge-with-develop: 3 conflicted files (layout.tsx, game-page.tsx, game-page.test.tsx) — resolution notes recorded in handover doc. Keep `myColor !== Color.UNSPECIFIED` on ResultDialog when resolving.
Final FIX-NOW: dispatched (sonnet)
Final FIX-NOW: implementer DONE (commit da35f13); scoped re-review dispatched
Final FIX-NOW: re-review — all 3 ADDRESSED, no new Critical/Important (minor: 50 ms settle can mask a regression under load; QueueStatus{false} invalidate untested).
Task 11: final checks on da35f13 — make gen no diff; make test exit 0 (catalog 98, Go 27 pkgs ok, web 38 files / 257 tests, admin 1, api 3); pnpm -r typecheck, pnpm lint, web build all exit 0. Private stack torn down (down -v). Docs: web-community handover rewritten, web-player-app handover + spec updated.
Task 11: complete (docs commit)
