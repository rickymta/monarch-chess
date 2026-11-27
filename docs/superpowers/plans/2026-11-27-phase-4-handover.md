# Giai đoạn 4 (Admin): ghi chú bàn giao

> **Trạng thái (2026-11-27):** dừng giữa chừng theo yêu cầu chủ dự án (chuyển sang máy khác). Task 1–4 đã xong và qua review. Task 5 đã có code và test chạy qua, nhưng **chưa review**; đã commit dưới dạng WIP. Task 6–18 chưa bắt đầu.

- **Worktree:** `.claude/worktrees/admin-console-b4275f`
- **Branch:** `feature/quandh/admin_console`, tách từ `develop` @ `8e5a8eb`. Chưa push, chưa merge.
- **Kế hoạch:** `docs/superpowers/plans/2026-11-27-phase-4-admin.md`. Chủ dự án đã duyệt ngày 2026-11-27, chọn đúng mọi đề xuất (4 câu hỏi sản phẩm và mục tự chốt).
- **Quy trình đang dùng:** `superpowers:subagent-driven-development`. Sonnet viết code, Opus review từng task, Haiku điều tra. Ledger gốc nằm ở `.superpowers/sdd/2026-11-27-phase-4-admin/progress.md`. Thư mục này bị git-ignore nên sẽ mất khi sang máy khác; bản chép nằm ở cuối file này.

## Task đã xong

| Task | Nội dung | Commit | Review |
|---|---|---|---|
| 1 | Proto admin, `AdminProgressionService`, mount server qua `server.Deps` | `fe72ab0..2bf4132` (`fd7e77a`, sửa `2bf4132`) | Opus: 1 Important (rule uuid trên `ListAuditLogRequest.target_id`), đã sửa → Approved |
| 2 | Migration `00007_admin`, `internal/audit` (append-only), interceptor phân quyền `admin.Procedures`, helper testenv (`SetRole`, `Staff`) | `2bf4132..4318166` | Opus: Approved, không có Important |
| 3 | `AdminUserService.ListUsers` / `GetUser` | `4318166..6627460` (`dda77bf`, sửa `6627460`) | Opus: 1 Important (converter Report đặt sai package, chuyển thành `report.ReportProto`), đã sửa → Approved |
| 4 | Khoá, mở khoá, đăng xuất mọi phiên, cộng/trừ điểm, reset Elo, xác minh email, đổi vai trò | `6627460..a7157d2` (`26d7458`, sửa `a7157d2`) | Opus: 1 Important (thiếu test phân quyền cho từng RPC), đã sửa kèm 3 Minor → Approved |

Các file `task-N-brief.md` có thể sinh lại từ kế hoạch. Báo cáo của implementer và reviewer chỉ có trong `.superpowers/` (mất khi sang máy khác); phần quan trọng đã tóm tắt ở đây.

## Task đang dở: Task 5 (AdminGameService)

- **Commit:** `f9b6a2f` `WIP(game): Task 5 AdminGameService …`.
- **Đã có:**
  - `internal/game/admin.go`: `AdminService` với `ListGames`, `GetGame`, `ExportPgn`, `AbortGame`; `(*Service).AdminAbort` ghi audit `game.abort` trong cùng transaction và kết thúc ván qua `endGame`;
  - `internal/game/pgn.go`: `PGN(...)`;
  - `db/queries/admin_games.sql` và file sqlc sinh ra;
  - nối `AdminGame` trong `app.go`;
  - comment `actionTx.seated`;
  - test `TestAdminListGames`, `TestAdminGetGameWithMoves`, `TestAdminExportPgn`, `TestAdminAbortActive`, `TestAdminAbortWaitingRoom`, `TestAdminAbortFinishedFails`, `TestAdminGameAuthz`, `TestPGN`.
- **Đã kiểm:** `go build ./...` và `go vet ./internal/game/` sạch; `go test ./internal/game/ -run 'TestAdmin|TestPGN' -count=1` qua.
- **Còn thiếu:**
  1. Đối chiếu lại brief Task 5 trong kế hoạch: implementer bị dừng ngay khi đang "viết phần cài đặt", nên phải tự soát từng mục của brief.
  2. Chạy `make gen` và kiểm `git diff --exit-code` (idempotent).
  3. Chạy `cd backend-go && go test ./internal/game/ -count=1 -race`.
  4. Gửi review Task 5 (Opus), đi vòng sửa nếu cần, rồi squash hoặc để nguyên commit WIP kèm commit sửa. Commit cuối nên mang subject `feat(game): AdminGameService danh sách, xem lại, PGN, huỷ ván`.
- **Điểm nên để reviewer soi:**
  - `AdminAbort` dựng `actionTx` với `seated = false`. Cần kiểm `endGame` và các nhánh `requirePlayer` không phụ thuộc `seated` theo cách sai.
  - Phân trang cục bộ `pageOf` lặp lại `admin.effectivePage` (game không được import admin).
  - `ListGames` lọc theo `query`: mã phòng khớp chính xác, hoặc ILIKE tên có escape.

## Việc tiếp theo, theo thứ tự

1. Hoàn tất Task 5 như mục trên.
2. Task 6 → Task 11 (backend), mỗi task theo quy trình implementer (Sonnet) → review (Opus) → vòng sửa. Brief lấy từ kế hoạch. Riêng Task 6 (`AnnulGame`) phải có test chạy song song với worker tiến trình.
3. Task 12 → Task 17 (frontend `apps/admin`). Theo phán quyết dưới đây, Task 14 phải tách `BanDialog` thành component riêng.
4. Task 18:
   - smoke trên stack Docker riêng (`docker compose -p monarch-p4` với port khác), không đụng project `monarch-dev`;
   - `make gen` idempotent, `make test`;
   - review cả branch;
   - cập nhật roadmap, followups giai đoạn 2/3 và viết `2026-11-27-phase-4-followups.md`.
5. Báo HEAD cho phiên gốc. Không tự merge vào `develop`, không push.

## Phán quyết đã ghi (ledger)

- **Pre-flight, T14 → T16:** Task 14 làm hộp thoại khoá thành component riêng `frontend/apps/admin/src/pages/users/ban-dialog.tsx`, export `BanDialog({user, open, onOpenChange})`, để Task 16 (Báo cáo) dùng lại.
- **Task 4, `SetUserRole`:** chỉ kiểm "không tự đổi vai trò của mình", không kiểm thứ bậc vai trò. Nếu kiểm thứ bậc thì admin không bao giờ hạ được admin khác, trái với quy tắc đã duyệt "muốn khoá admin thì hạ vai trò trước". RPC này vốn chỉ admin gọi được. Actor và target được khoá theo thứ tự id, và sau khi khoá thì kiểm lại actor vẫn là admin. `MsgLastAdmin` là chốt phòng thủ, thực tế gần như không chạm tới.
- **Task 4, `auth.Sessions.Authenticate`:** kiểm khoá tài khoản trước khi kiểm phiên bị thu hồi hoặc hết hạn. Nhờ vậy cookie cũ của người bị khoá nhận `PermissionDenied` kèm lý do, đúng yêu cầu của brief. Reviewer đã kiểm: không ảnh hưởng xấu tới procedure công khai, `Logout` hay `IssueTicket`.

## Finding đang park (Minor, để review cuối phân loại)

Không có finding Critical hoặc Important nào còn mở. Các Minor đã hoãn:

- **Task 1:**
  - RED chỉ là lỗi biên dịch;
  - `server.go` lặp khối mount (theo quy ước cũ).
- **Task 2:**
  - biến `min` che hàm dựng sẵn trong `authz.go`;
  - assertion Down của `TestMigration00007` còn lỏng;
  - bằng chứng TDD mỏng.
  (Việc gắn IP vào audit đã được Task 4 kiểm end-to-end.)
- **Task 3:**
  - `ListUsers` (đếm và danh sách) và `GetUser` không đọc cùng một snapshot;
  - trang rỗng vẫn chạy thêm truy vấn;
  - `effectivePage` lặp logic phân trang của shop;
  - thiếu test: page 0, dấu `\` trong query, lý do khoá bị ẩn khi khoá đã hết hạn;
  - fixture test dùng `now()` của SQL;
  - `report.tsProto` trùng helper `admin.ts`.
- **Task 4:**
  - `RevokeUserSessions` ghi audit cả khi `revoked: 0` (cố ý, vì vẫn đóng socket);
  - `SetUserRole` có một lần đọc thừa trước transaction;
  - phần `after` trong audit của `BanUser` dựng tay, lặp `banStateOf`;
  - `MarkEmailVerified` vẫn dùng `now()` của SQL;
  - `JoinQueue` sát thời điểm commit lệnh khoá có thể vào hàng đợi sau `Queue.Leave`;
  - chưa có unit test auth cho thứ tự kiểm khoá trước thu hồi;
  - chưa có test `reason` rỗng;
  - các ca "được phép" trong `TestUserWriteAuthz` chỉ kiểm "không bị từ chối";
  - `LiftOpenBans` đóng dấu "đã gỡ" cả các lần khoá đã tự hết hạn;
  - `RevokeAllUserSessions` có hai tham số thời gian trùng nhau.
- **Câu hỏi sản phẩm cho followups giai đoạn 4:** `AdjustPoints`, `ResetRating`, `VerifyUserEmail` cho phép admin thao tác trên chính mình, ví dụ tự cộng điểm (có ghi audit). Quy tắc "không thao tác với chính mình" đã duyệt mới nói rõ cho khoá, mở khoá và đăng xuất.

## Ghi chú môi trường

- Đã chạy `pnpm install --frozen-lockfile` trong `frontend/` (Task 1) để `make gen-ts` chạy được. `node_modules` bị git-ignore, nên sang máy mới cần chạy lại.
- Proto đã đổi: `admin_*.proto`, `report.proto`, file mới `admin_progression.proto`. Branch `web_community` cần chạy `make gen` khi merge.
- `.superpowers/sdd/2026-11-27-phase-4-admin/` còn có `context.md`, `implementer-contract.md`, `reviewer-contract.md`, `pkg.sh` (dựng diff review, bỏ code sinh). Đều dựng lại được từ kế hoạch nếu cần.

## Phụ lục: bản chép ledger `progress.md`

```
# SDD ledger — plan: docs/superpowers/plans/2026-11-27-phase-4-admin.md

Spec: docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md (§9–10), docs/superpowers/specs/2026-11-27-progression-design.md (§5.8)
Branch: feature/quandh/admin_console. Plan approved by owner 2026-11-27 (all proposals accepted). Start HEAD fe72ab0.
Models: implementer = sonnet, task reviewer = opus, investigation = haiku (user CLAUDE.md rule).

## Pre-flight scan

| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1 → T2..T11 | proto fields, AdminProgressionService, server.Deps fields | consistent |
| T2 → T3..T11 | audit.Record, audit.WithIP/IPFrom, admin.Procedures, testenv Staff/SetRole, migration 00007 | consistent; later tasks append to 00007 only if needed |
| T3 → T4 | admin.UserService, toAdminUser (same users.go) | consistent |
| T5 → T6 | game.AdminService (same admin.go), endGame refactor | consistent |
| T9 | NewController gains log param → app.go + cmd/api/system.go callers | T9 owns both edits |
| T10 | progression.MaxAttempts export + ListDue param | self-consistent |
| T11 → hub | StaffTopics wraps game.TopicLookup in app.go | consistent |
| T8 → T17 | AdminCatalogService.ListItems (reward_only items for selects) | consistent |
| T14 → T16 | T16 reuses "BanDialog" from T14, but T14 text never names it | RULING below |
| T12 → T13..T17 | useAuth, hasRole, DataTable, ReasonDialog, renderAdmin, useAdminStats | consistent |
| T1 vs GC | reason required list (ban, unban, adjust, reset, set_role, abort, annul); verify/retry/update-item reasons optional | consistent |
| each task self-consistency | tests vs interfaces checked T1–T18 | no contradictions found |

Ruling: T14 implements the ban dialog as its own component `frontend/apps/admin/src/pages/users/ban-dialog.tsx` exporting `BanDialog({user, open, onOpenChange})` — T16 needs to reuse it — cost if wrong: small refactor in T16.

## Tasks
Task 1: dispatched (BASE fe72ab0, implementer a9f587641f54eefaa, sonnet)
Task 1: implementer DONE fd7e77a; reviewer a259e0899204e8e0e (opus) dispatched
Task 1: minor (deferred): no max_len on ListUsersRequest.query, ListAuditLogRequest.action, Setting.key
Task 1: minor (deferred): BanUserRequest permanent=false && until unset must be rejected by Task 4 handler (brief already requires)
Task 1: minor (deferred): RED was compile-only; server.go repeated mount blocks (existing convention)
Task 1: fix round 1/5 (1 addressed, 0 open — audit target_id uuid rule; commits fd7e77a..2bf4132)
Task 1: complete (commits fe72ab0..2bf4132, review clean)
Task 2: dispatched (BASE 2bf4132, implementer a74e84831eb6ec650, sonnet)
Task 2: implementer DONE 4318166 (RED only for TestAdminAuthz); reviewer ac496673178d98bd7 (opus)
Task 2: minor (deferred): interceptor IP stamping not tested end-to-end (later audit-row tests may cover; check IP in a Task 4 audit assertion)
Task 2: minor (deferred): `min` var shadows builtin in authz.go; TestMigration00007 Down assertion loose; thin TDD evidence
Task 2: complete (commits 2bf4132..4318166, review clean)
Task 3: dispatched (BASE 4318166, sonnet)
Task 3: implementer DONE dda77bf (implementer a99c206854ca901f4); reviewer aabf5bb125e63cf0d
Task 3: minor (deferred): ListUsers count/list and GetUser reads not one snapshot (acceptable admin view); empty-page extra queries; effectivePage duplicates shop paging; test gaps (page 0, backslash, LastSeenAt comment, expired ban reason hidden); test seeds use SQL now()
Task 3: fix round 1/5 (1 addressed, 0 open — reportProto moved to report.ReportProto; commits dda77bf..6627460)
Task 3: minor (deferred): report.tsProto duplicates admin.ts helper
Task 3: complete (commits 4318166..6627460, review clean)
Task 4: dispatched (BASE 6627460, sonnet)
Task 4: implementer DONE_WITH_CONCERNS 26d7458 (aaaf025fe2ab5f70a)
Ruling: SetUserRole uses self-check only (no rank check) — plan applied canActOn to SetUserRole, which would make admins unable to demote other admins and contradict the approved "demote first, then ban" rule; SetUserRole is admin-only anyway — cost if wrong: admins can demote each other (intended by owner answer 1).
Ruling: Authenticate checks ban before revoked/expired so a banned user's old cookie gets PermissionDenied+reason (brief requirement) — reveals ban reason only to the holder of that user's own token — cost if wrong: small auth change to revert.
Task 4: reviewer a6d29c68fbff73868 (opus)
Task 4: minor (deferred): RevokeUserSessions audits revoked:0 (deliberate: still closes sockets); redundant GetUserByID in SetUserRole; BanUser audit after duplicates banStateOf; MarkEmailVerified uses SQL now(); JoinQueue race right before ban commit; no auth unit test for ban-before-revoked; no empty-reason test
Task 4: question for followups: AdjustPoints/ResetRating/VerifyUserEmail allow acting on self (admin can credit own points, audited) — owner rule "never yourself" was stated for ban/unban/revoke; list in phase-4 followups
Task 4: fix round 1/5 (1 addressed, 0 open — per-RPC authz tests; + lift all open bans, no-op reset audit, expired sessions filter; commits 26d7458..a7157d2)
Task 4: minor (deferred): TestUserWriteAuthz "allowed" cases only assert not-denied; LiftOpenBans stamps naturally-expired bans as lifted; RevokeAllUserSessions has duplicate At/Now params
Task 4: complete (commits 6627460..a7157d2, review clean)
Task 5: dispatched (BASE a7157d2, sonnet)
Task 5: STOPPED by owner request (implementer killed mid-implementation); WIP commit f9b6a2f — build/vet ok, TestAdmin*/TestPGN pass; not reviewed
```
