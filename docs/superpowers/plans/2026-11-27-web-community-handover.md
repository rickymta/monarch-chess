# Bàn giao: nối app người chơi vào API giai đoạn 3 (web-community)

> Cập nhật 2026-11-27: **dừng giữa chừng** theo yêu cầu chủ dự án (chuyển sang máy khác). Đã xong 5/11 task, Task 6 đang dở. Chưa push, chưa merge.

## Vị trí
- Worktree `.claude/worktrees/web-community-b4597c`, branch `feature/quandh/web_community`, tách từ `develop` @ `8e5a8eb`.
- Kế hoạch (chủ dự án đã duyệt, theo mặc định): [`2026-11-27-web-community.md`](2026-11-27-web-community.md). Mục "Trả lời của chủ dự án" ở cuối kế hoạch ghi các câu trả lời (điều hướng, quyền báo cáo, thẻ xếp hạng ở sảnh).
- Cách làm: `superpowers:subagent-driven-development`. Sonnet viết code từng task, Opus review từng task (spec + chất lượng), vòng sửa resume đúng implementer, sau đó Opus re-review phạm vi hẹp. Cuối cùng là một lượt Opus review cả nhánh.
- Không push `openai`; push `origin` và merge `develop` phải hỏi chủ dự án. Không sửa `frontend/apps/admin/**` (phiên phase4-admin đang làm).

## Task đã xong (đều qua review)
| Task | Nội dung | Commit | Review |
|---|---|---|---|
| 1 | Backend `Game.outcome` (Elo, điểm, XP, rank đã lưu), đọc từ các bảng sẵn có, không migration. File mới `internal/game/results.go`, `db/queries/game_results.sql` | `79dbbc0` | sạch ngay lượt đầu |
| 2 | Backend `GetPublicProfile` điền `ratings` (mặc định 1200) và `games_played` (ván đã kết thúc) | `bf82ecd` | sạch ngay lượt đầu |
| 3 | Web: socket khách theo nhu cầu (`useGuestRealtime`), `useConnectionId`, `useServerEvent`; `Hello.guest` khi đang đăng nhập ⇒ mất phiên. Vòng đời socket tách sang `src/realtime/socket.ts` | `7b54b31`, `a334625` | 1 vòng sửa (tách file + test vòng đời) |
| 4 | Web: banner và bảo trì (`src/system/*`), khoá Tạo phòng/Vào phòng khi bảo trì, menu avatar đóng bằng Escape/bấm ngoài | `e4a5b66`, `e7ac887` | 1 vòng sửa (xem phán quyết Task 4) |
| 5 | Web: ghép trận (`src/matchmaking/*`): thẻ ở sảnh (đầu trang, full width), chỉ báo ở thanh trên, tự chuyển vào ván; `src/game/preset-grid.tsx` dùng chung | `eef5ac0`, `351a97a` | 1 vòng sửa (đọc lại hàng đợi khi kết nối lại) |

Test sau Task 5: Go `./internal/game/ ./internal/progression/ ./internal/account/` qua; web 211 test qua, typecheck và lint sạch (theo báo cáo implementer).

## Task đang dở: Task 6 (bảng xếp hạng)
- Commit WIP `455c31d`: có `frontend/apps/web/src/components/ui/tabs.tsx` (81 dòng), `tabs.test.tsx`, `pages/leaderboard.test.tsx` (đang ở bước RED). **Test bảng xếp hạng đang hỏng** cho tới khi làm xong task.
- Chưa có: `pages/leaderboard.tsx`, `components/leaderboard-preview.tsx`; route `/bang-xep-hang` (dưới `layoutRoute`, không guard) và chuyển `/nguoi-choi/$id` ra khỏi `authedRoute` trong `router.tsx`; điều hướng (desktop: Sảnh, Xếp hạng, Cửa hàng, Bộ sưu tập, Lịch sử; thanh dưới điện thoại: Sảnh, Xếp hạng, Cửa hàng, Lịch sử, "Bộ sưu tập" vào menu avatar); cửa hàng dùng `Tabs`; thay ô "Bảng xếp hạng" ở sảnh bằng `LeaderboardPreview`; hồ sơ công khai chạy được khi là khách.
- Implementer bị dừng giữa chừng: cần kiểm `tabs.tsx` và hai file test có khớp brief (Task 6 trong kế hoạch) trước khi viết tiếp, rồi qua review như các task khác.

## Còn lại
Task 6 (dở), 7 (chế độ khán giả trên `/van/$id`), 8 (trang `/xem` + thẻ ván live ở sảnh, xoá hẳn "Sắp có"), 9 (báo cáo người chơi + bẫy focus cho Dialog), 10 (màn kết quả/lịch sử/hồ sơ đọc `outcome`), 11 (chốt: `make test`, `pnpm -r typecheck`, `pnpm lint`, build web, chơi thử trên stack Docker riêng `-p monarch-wc` với port khác, cập nhật handover web + spec). Sau đó review cả nhánh bằng Opus, xử lý các minor đang park, báo HEAD. Không tự merge.

## Phán quyết đã ghi
- **Task 3:** bỏ qua bước RED chỉ là lỗi quy trình, không làm lại được; các implementer sau được nhắc chạy RED thật. Việc tách `socket.ts` phải kèm test vòng đời (nhu cầu về 0 khi provider còn mount, StrictMode chỉ một socket, khách → đăng nhập).
- **Task 4 (lỗi trong kế hoạch):** backend còn phát `Announcement` chỉ có message trên topic `system` (`progression/rollover.go:225`, "Mùa X đã bắt đầu."). Vì vậy: `Announcement` có `maintenance=true` hoặc `banner` khác rỗng mới coi là snapshot của Controller (`cancelQueries` rồi `setQueryData`); loại còn lại không ghi vào cache mà invalidate `GetSystemStatus` ngay và thêm một lần sau 6 giây (cache settings phía server trễ tối đa 5 giây khi đổi bằng CLI), và hiện toast nếu message khác thông điệp bảo trì khi đang không bảo trì. Thêm `refetchInterval: 30_000` để khách không bị cũ quá 30 giây. Dải bảo trì tách câu có dấu chấm.
- **Task 5:** khi socket kết nối lại (connection id mới sau một id trước đó) thì invalidate `GetMe`; nếu GetMe chuyển từ đang chờ sang có `activeGameId` mới thì vào ván. Gộp các minor: invalidate GetMe sau khi `JoinQueue` thành công; giữ `joinedAt` cũ khi lệch < 1500 ms để đồng hồ chờ không lùi; reset số người trong hàng khi đổi user; thẻ ghép trận full width.

## Finding đang park (để lượt review cả nhánh phân loại)
- **T1:** thiếu test ván hòa và ván bị annul; comment proto nên nói rank bằng 0 khi ván không đổi rank mùa; `results_test.go:132` dùng `proto.Equal`; vòng lặp thừa `results.go:44-47`.
- **T2:** chưa test ván giao hữu được đếm và ván huỷ không được đếm trong `games_played`; slice `want` lặp; chưa assert hồ sơ người thua.
- **T3:** chưa test fallback `onAuthLost` mặc định với `Hello.guest`; cleanup `update()` ghi owner cũ; JSDoc `onEvent` trong `socket.ts` tự mâu thuẫn.
- **T4:** banner A → "" → A vẫn bị ẩn; chưa test việc ẩn banner còn giữ sau khi remount; các test khác thiếu stub `SystemService` mặc định; menu avatar nên dùng `pointerdown` và trả focus khi Escape; điều kiện toast nên là `cached?.maintenance === false`; xoá timer 6 giây khi có snapshot mới.
- **T5:** `seen` trong `match-watcher.tsx` không reset khi đổi user (user sau có ván dở sẽ bị toast "Đã tìm được đối thủ!" và chuyển trang — nên sửa); nên `cancelQueries(me)` ở nhánh xoá hàng đợi; luật "đang chờ → có ván mới" cũng toast với ván không phải ghép trận; toast bảo trì đọc giá trị lúc render; lỗi rời hàng từ chỉ báo bị nuốt, `pending` không dùng chung; `label()` sai với thể thức không tròn phút; còn thiếu vài test (khoá nút khi có ván dở/bảo trì, lỗi `JoinQueue`, toast tìm được trận).

## Bước tiếp theo cho phiên mới
1. Đọc kế hoạch, file này và `global-constraints` (mục Global Constraints + "Trả lời của chủ dự án" trong kế hoạch).
2. Chạy lại `superpowers:subagent-driven-development`, tạo ledger mới trong `.superpowers/sdd/` (thư mục này bị git-ignore, ledger cũ chép ở dưới), bắt đầu từ Task 6 với BASE `455c31d`.
3. Chơi thử cần stack riêng; stack `monarch-dev` của chủ dự án không được `make dev`/`make dev-down`. API cần `PUBLIC_ORIGINS` chứa origin của web khi chạy ở cổng khác.
4. Ghi chú phối hợp với phase4-admin: web-community thêm `Game.outcome = 21` và `message GameOutcome` trong `common.proto`, không có migration.

---

## Phụ lục: ledger `progress.md` (nguyên văn)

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
