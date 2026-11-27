# Giai đoạn 4 (Admin): ghi chú bàn giao

> **Trạng thái (2026-11-27): đã xong cả 18 task, chờ phiên gốc merge.** Mọi task đã qua review của Opus; review cả branch (backend và frontend) kết luận "Ready to merge" sau đợt sửa cuối. `make gen` idempotent, `make test` qua, smoke (`TestSmokeAdmin` cùng 4 suite cũ) qua trên stack Docker riêng `monarch-p4`, và đã đi qua đủ 9 khu vực của app admin bằng trình duyệt. Việc tồn đọng: `2026-11-27-phase-4-followups.md`.

- **Worktree:** `.claude/worktrees/admin-console-b4275f`
- **Branch:** `feature/quandh/admin_console`, tách từ `develop` @ `8e5a8eb`. Chưa push, chưa merge. `develop` local hiện ở `4a7f234`; xung đột dự kiến ghi ở mục "Ghi chú khi merge" của file followups.
- **HEAD:** xem `git log -1`.
- **Kế hoạch:** `docs/superpowers/plans/2026-11-27-phase-4-admin.md`. Chủ dự án đã duyệt ngày 2026-11-27, chọn đúng mọi đề xuất (4 câu hỏi sản phẩm và mục tự chốt).
- **Quy trình đã dùng:** `superpowers:subagent-driven-development`. Sonnet viết code, Opus review từng task và review cả branch, Haiku điều tra. Ledger gốc nằm ở `.superpowers/sdd/2026-11-27-phase-4-admin/progress.md`. Thư mục này bị git-ignore nên sẽ mất khi sang máy khác; bản chép nằm ở cuối file này.

## Các task

| Task | Nội dung | Commit | Review |
|---|---|---|---|
| 1 | Proto admin, `AdminProgressionService`, mount server qua `server.Deps` | `fe72ab0..2bf4132` | 1 Important (rule uuid của `target_id` audit), đã sửa → Approved |
| 2 | Migration `00007_admin`, `internal/audit` append-only, interceptor `admin.Procedures`, helper testenv | `2bf4132..4318166` | Approved, không có Important |
| 3 | `ListUsers` / `GetUser` | `4318166..6627460` | 1 Important (converter Report sai package), đã sửa → Approved |
| 4 | Khoá, mở khoá, đăng xuất mọi phiên, điểm, reset Elo, xác minh email, đổi vai trò | `6627460..a7157d2` | 1 Important (thiếu test phân quyền từng RPC), đã sửa → Approved |
| 5 | `AdminGameService`: danh sách, xem lại, PGN, huỷ ván | `a7157d2..c487ed3` (WIP `f9b6a2f` + sửa) | 2 Important (query dạng mã phòng bỏ qua tìm tên; thiếu refactor `endGame`), đã sửa → Approved |
| 6 | `AnnulGame` hoàn Elo, điểm, ghi outbox `annul` | `c487ed3..9c79bad` | 1 Important (worker vẫn cộng tiến trình cho ván đã annul), đã sửa → Approved |
| 7 | Hàng đợi báo cáo cho moderator | `9c79bad..664d364` | Approved, không có Important |
| 8 | Admin sửa vật phẩm, xem doanh số | `664d364..81dcbce` | 1 Important (`UpdateItem` ghi audit khi không đổi gì), đã sửa → Approved |
| 9 | `AdminSettingsService`, bảo trì, banner, siết validate cài đặt | `81dcbce..6b39e88` | 1 Important (kiểm no-op đọc cache 5 giây cũ), đã sửa → Approved |
| 10 | Outbox tiến trình (xem, thử lại), đọc audit log | `6b39e88..4cc340a` | Approved, không có Important |
| 11 | Số liệu dashboard, biểu đồ theo ngày, `AdminStats` qua topic `admin` | `4cc340a..ccc4480` | Approved, thêm một commit dọn Minor |
| 12 | Frontend: đăng nhập kiểm vai trò, điều hướng theo quyền, `DataTable`, socket admin | `ccc4480..94643f2` | 2 Important (phiên hết hạn hiện NoAccess; stub WebSocket không áp), đã sửa → Approved |
| 13 | Dashboard số liệu live và biểu đồ | `94643f2..89a64d5` | Approved, thêm một commit dọn Minor |
| 14 | Người dùng: tìm kiếm, hồ sơ, thao tác kiểm duyệt (`BanDialog` tách riêng) | `89a64d5..e824f49` | 2 Important (hàng không dùng được bằng bàn phím; tab ván ẩn lỗi), đã sửa → Approved |
| 15 | Ván đấu: danh sách, xem lại nước đi, PGN, huỷ, annul | `e824f49..5f049a5` | Approved, thêm một commit dọn Minor |
| 16 | Báo cáo, audit log, outbox tiến trình | `5f049a5..44b4622` | 2 Important (ghi chú bị cắt 500 ký tự và sai nhãn; thiếu lọc actor từ hồ sơ), đã sửa → Approved |
| 17 | Cửa hàng, cài đặt, thưởng level và mùa, bảo trì, banner | `44b4622..2db9e3b` (gồm cả `84449c5` của Task 18) | 1 Important (kiểm phút dạng số thực từ chối số giây hợp lệ), đã sửa → Approved |
| 18 | Smoke `TestSmokeAdmin` (`84449c5`); sửa lỗi tải cứng trang do `getMe` bị huỷ (`6c255e1`) và lỗi UI thấy qua trình duyệt (`7b5c582`); sửa theo review cả branch: frontend `670de74`, backend `b736985`; tài liệu chốt giai đoạn | `84449c5`, `6c255e1..HEAD` | Review cả branch: backend Ready to merge (4 Minor đã sửa); frontend 1 Important (admin không đổi được vai trò của admin khác trên UI), đã sửa → Ready to merge |

Các file `task-N-brief.md` có thể sinh lại từ kế hoạch. Báo cáo của implementer và reviewer chỉ có trong `.superpowers/` (mất khi sang máy khác); phần quan trọng đã tóm tắt ở đây và trong file followups.

## Việc còn lại cho phiên gốc

1. Hỏi chủ dự án trước khi merge vào `develop`; không tự push.
2. Khi merge: làm theo mục "Ghi chú khi merge" trong `2026-11-27-phase-4-followups.md` (chạy `make gen`, xử lý xung đột với `develop`, lưu ý thay đổi hành vi).
3. Stack smoke `monarch-p4` đã được dọn (`down -v`) sau lượt smoke cuối; muốn chạy lại thì dựng lại theo mục ghi chú môi trường.

## Phán quyết đã ghi (ledger)

- **Pre-flight, T14 → T16:** Task 14 làm hộp thoại khoá thành component riêng `frontend/apps/admin/src/pages/users/ban-dialog.tsx`, export `BanDialog({user, open, onOpenChange})`, để Task 16 (Báo cáo) dùng lại.
- **Task 4, `SetUserRole`:** chỉ kiểm "không tự đổi vai trò của mình", không kiểm thứ bậc vai trò. Nếu kiểm thứ bậc thì admin không bao giờ hạ được admin khác, trái với quy tắc đã duyệt "muốn khoá admin thì hạ vai trò trước". RPC này vốn chỉ admin gọi được. Actor và target được khoá theo thứ tự id, và sau khi khoá thì kiểm lại actor vẫn là admin. `MsgLastAdmin` là chốt phòng thủ, thực tế gần như không chạm tới. (Review cả branch frontend phát hiện UI chưa theo phán quyết này; đã sửa ở `670de74`.)
- **Task 4, `auth.Sessions.Authenticate`:** kiểm khoá tài khoản trước khi kiểm phiên bị thu hồi hoặc hết hạn. Nhờ vậy cookie cũ của người bị khoá nhận `PermissionDenied` kèm lý do, đúng yêu cầu của brief. Reviewer đã kiểm: không ảnh hưởng xấu tới procedure công khai, `Logout` hay `IssueTicket`.

## Finding đang park

Không có finding Critical hoặc Important nào còn mở. Mọi Minor đã hoãn, câu hỏi cho chủ dự án và ghi chú khi merge đã được phân loại trong `2026-11-27-phase-4-followups.md`.

## Ghi chú môi trường

- Đã chạy `pnpm install --frozen-lockfile` trong `frontend/` (Task 1) để `make gen-ts` chạy được. `node_modules` bị git-ignore, nên sang máy mới cần chạy lại. Task 15 thêm `chess.js` vào `apps/admin` (đã có trong `pnpm-lock.yaml`).
- **Smoke chạy trên stack Docker riêng** `monarch-p4`, không đụng project `monarch-dev`:
  - `docker compose -f deploy/compose.dev.yaml -f <override> -p monarch-p4 up -d`, rồi migrate, seed và tạo admin bằng `api admin create`;
  - file override (không commit, đặt ở scratchpad) dùng `ports: !override` để thay hẳn danh sách port của file gốc (nếu không, Compose cộng dồn port và đụng `monarch-dev`): API 18080, metrics 19090, Postgres 15432, Redis 16379, Mailpit 11025/18025, web 15173, admin 15174;
  - chạy smoke với `-base=http://localhost:18080 -mailpit=http://localhost:18025 -admin-email=… -admin-password=…`; app admin ở `http://localhost:15174/admin/`;
  - `register:ip` giới hạn 5 lần/giờ: trước mỗi lần chạy lại smoke phải xoá các khoá `rl:*` trong Redis của `monarch-p4` (port 16379).
- Nội dung file override đã dùng:

```yaml
# Separate smoke stack for feature/quandh/admin_console: docker compose -p monarch-p4
x-api-env: &api-env
  HTTP_ADDR: ":8080"
  METRICS_ADDR: ":9090"
  DATABASE_URL: postgres://monarch:monarch@postgres:5432/monarch?sslmode=disable
  REDIS_URL: redis://redis:6379/0
  PUBLIC_ORIGINS: http://localhost:15173,http://localhost:15174
  PUBLIC_URL: http://localhost:15173
  COOKIE_SECURE: "false"
  SMTP_ADDR: mailpit:1025
  MAIL_FROM: "Monarch <no-reply@monarch.local>"
  LOG_LEVEL: debug
  BOOTSTRAP_ADMIN_EMAIL: ""
services:
  postgres:
    ports: !override ["15432:5432"]
  redis:
    ports: !override ["16379:6379"]
  mailpit:
    ports: !override ["11025:1025", "18025:8025"]
  migrate:
    environment: *api-env
  seed:
    environment: *api-env
  api:
    environment: *api-env
    ports: !override ["18080:8080", "19090:9090"]
  web:
    ports: !override ["15173:5173"]
  admin:
    ports: !override ["15174:5174"]
```

- `.superpowers/sdd/2026-11-27-phase-4-admin/` còn có `context.md`, `frontend-context.md`, `implementer-contract.md`, `reviewer-contract.md`, `pkg.sh` (dựng diff review, bỏ code sinh), `branch-review-backend.md`, `branch-review-frontend.md`. Nội dung review cả branch đã chuyển vào file followups; các file còn lại dựng lại được từ kế hoạch nếu cần.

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
Task 5: RESUMED in new session; make gen idempotent ok; reviewer (opus) dispatched on a7157d2..f9b6a2f
Task 5: go test ./internal/game -race PASS (68s); reviewer a5daa07802224150e (opus): Needs fixes — 2 Important (code-shaped query skips name search; endGame refactor missing)
Task 5: minor (deferred): ListGames count/list not one snapshot; per-row loadPlayers; PGN Site always "?"; cross-package paging/likePattern copy (game can't import admin)
Task 5: fix round 1/5 (2 Important + signature + 4 minor addressed, 0 open; commit c487ed3); re-review Approved
Task 5: minor (deferred): no test asserts AbortGameResponse carries code
Task 5: complete (commits a7157d2..c487ed3, WIP f9b6a2f kept + fix commit, review clean)
Task 6: dispatched (BASE c487ed3, sonnet)
Task 6: implementer DONE 588523f; reviewer (opus) dispatched
Task 6: reviewer a577dbb021dd90204 (opus): Needs fixes — 1 Important (finish worker awards progression for already-annulled game; guard in processOne)
Task 6: minor (deferred): TestAnnulConcurrent refund check n>1 cosmetic; race window probabilistic
Task 6: fix round 1/5 (1 Important + 4 minor addressed, 0 open; commit 9c79bad); re-review Approved
Task 6: minor (deferred): annul_test leftover version scan; refund n>1 cosmetic; no progression-level test for annulled guard
Task 6: complete (commits c487ed3..9c79bad, review clean)
Task 7: dispatched (BASE 9c79bad, sonnet)
Task 7: implementer DONE 17244db (trailer amended by controller → 664d364); reviewer (opus) dispatched
Task 7: reviewer a7de51b947e5ebb61 (opus): Approved, no Important
Task 7: minor (deferred): note stored twice in audit (after.note + reason); audit payload/list note not asserted; open-queue tie-break id DESC; paging helper now in 3 packages; list/count not one snapshot; test helper clutter (equalIDs, alias name)
Task 7: complete (commits 9c79bad..664d364, review clean)
Task 8: dispatched (BASE 664d364, sonnet)
Task 8: implementer DONE 67da4e9; reviewer (opus) dispatched
Task 8: reviewer a381fb5a7d31331b5 (opus): Needs fixes — 1 Important (UpdateItem audits no-op)
Task 8: fix round 1/5 (1 Important + 5 minor addressed, 0 open; commit 81dcbce); re-review Approved
Task 8: minor (deferred): UpdateItem doc comment stale; blank-name test duplication; redundant audit-count assertion; cross-kind order not asserted
Task 8: complete (commits 664d364..81dcbce, review clean)
Task 9: dispatched (BASE 81dcbce, sonnet)
Task 9: implementer DONE_WITH_CONCERNS 00ea591 (impl before tests; RED compile-only; no test that running games keep old settings); reviewer (opus) dispatched
Task 9: reviewer a45c8c400c29e3419 (opus): Needs fixes — 1 Important (SetMaintenance/SetBanner no-op check reads stale 5s cache)
Task 9: minor (deferred): TDD RED compile-only (process); no game-level "keeps old settings" test (covered via Store); stricter validation silently reverts previously-accepted bad rows to defaults (merge note); concurrent UpdateSettings stale before
Task 9: fix round 1/5 (1 Important + 3 minor addressed, 0 open; commit 6b39e88); re-review Approved
Task 9: minor (deferred): twoRewardOnly no count/rows.Err check; failed audit logged twice
Task 9: complete (commits 81dcbce..6b39e88, review clean)
Task 10: dispatched (BASE 6b39e88, sonnet)
Task 10: implementer DONE 4cc340a; reviewer (opus) dispatched
Task 10: reviewer aa26b13bd286aa150 (opus): Approved, no Important
Task 10: minor (deferred): RetryOutbox on pending row returns OK unchanged (judgment; followups question); UserSummary mapper x3 + paging clamp copies → shared leaf package; stale attempts in multi-replica recordFailure; target_type alone & retry audit payload untested; jsonValue silent fallback
Task 10: complete (commits 6b39e88..4cc340a, review clean)
Task 11: dispatched (BASE 4cc340a, sonnet)
Task 11: implementer DONE 8dd2c1e; reviewer (opus) dispatched
Task 11: reviewer a3ec4d73abe5c406b (opus): Approved, no Important. Reviewer minor 3 (SetUserRole doesn't disconnect) is FALSE — controller checked users_write.go:531 calls s.disconnect after commit.
Task 11: minor fix round requested (StaffTopics ErrNoRows passthrough; SCAN dedupe; test discarded errors)
Task 11: minor (deferred): vnLoc dup of points.vn; 4 metric branches copy-paste; no global range index for 366-day series; StatsWorker builds own Bus (plan-mandated)
Task 11: polish commit ccc4480 (ErrNoRows passthrough, SCAN dedupe, test errors) — controller-verified diff
Task 11: complete (commits 4cc340a..ccc4480, review clean)
Backend checkpoint: full go test ./... -race at ccc4480 (background)
Task 12: dispatched (BASE ccc4480, sonnet); frontend-context.md added (Haiku survey)
Backend checkpoint ccc4480: go test ./... -count=1 -race ALL PASS
Task 12: implementer DONE_WITH_CONCERNS 617e83f (impl before tests, RED by mutation; hand-written dialog/select/tabs no radix; no useAdminStats test); reviewer (opus) dispatched
Task 12: reviewer a22cb138e764e12c9 (opus): Needs fixes — 2 Important (expired session shows NoAccess instead of redirect to login; test setup WebSocket stub never applies)
Task 12: fix round 1/5 (2 Important + 5 minor addressed, 0 open; commit 94643f2); re-review Approved
Task 12: minor (deferred): proxy errors mapped to Internal/Unimplemented may show English; layout errorComponent hides sidebar; dialog focus lost after failed confirm; expiry redirect drops ?next; TDD order inverted on 617e83f
Task 12: complete (commits ccc4480..94643f2, review clean)
Task 13: dispatched (BASE 94643f2, sonnet)
Task 13: implementer DONE_WITH_CONCERNS b6393ef (points issued/spent share one chart; Live dot untested); reviewer (opus) dispatched
Task 13: reviewer ab7096767254dbccf (opus): Approved, no Important; polish round requested for minors 1–7
Task 13: polish commit 89a64d5 (errorMessage, dashboard error, Live test, mergeSeries by day, VN-day range, vi-VN numbers; formatDate now dd/mm/yyyy) — controller-verified
Task 13: complete (commits 94643f2..89a64d5, review clean)
Task 14: dispatched (BASE 89a64d5, sonnet)
Task 14: implementer DONE_WITH_CONCERNS 52ef562 (DataTable onRowClick; router page() helper reshaped; only ban + adjust tested); reviewer (opus) dispatched
Task 14: reviewer ad46a2d24251e556e (opus): Needs fixes — 2 Important (row click not keyboard accessible; Games tab hides errors)
Task 14: fix round 1/5 (2 Important + 8 minor, commit bc9c011); re-review Approved; tiny follow-up requested (stale role preselect hazard, games error above pager)
Task 14: follow-up e824f49 (role preselect on open, games error above pager) — controller-verified, pnpm -r typecheck ok
Task 14: minor (deferred): list filters/profile tab not in URL; reset Elo/verify/revoke untested; focusable <tr> has no role
Task 14: complete (commits 89a64d5..e824f49, review clean)
Task 15: dispatched (BASE e824f49, sonnet)
Task 15: implementer DONE ffe6678; reviewer (opus) dispatched
Task 15: reviewer ab2f873efa1ea3659 (opus): Approved, no Important; polish round requested
Task 15: polish commit 5f049a5 (PGN download, refetch-error banner, memo SAN, role=img squares, FE0E, key, followLatest) — controller-verified
Task 15: minor (deferred): refetch-error banner and followLatest untested; chess.js eager in bundle (~24KB gz)
Task 15: complete (commits e824f49..5f049a5, review clean)
Task 16: dispatched (BASE 5f049a5, sonnet)
Task 16: implementer DONE b007202; reviewer (opus) dispatched
Task 16: reviewer a310c8274831cfd3d (opus): Needs fixes — 2 Important (report note capped 500 & labelled Lý do; audit actor 'chọn từ hồ sơ' missing)
Task 16: fix round 1/5 (2 Important + 5 minor, commit 44b4622); re-review Approved; one-off audit test failure judged timeout under load, no race
Task 16: minor (deferred → folded into Task 17 pre-step): maxlength=1000 assertion; move canActOn to lib/role.ts. Deferred: audit actor filter not synced to URL; mount debounce resets page; MAX_ATTEMPTS copy
Task 16: complete (commits 5f049a5..44b4622, review clean)
Task 17: dispatched (BASE 44b4622, sonnet)
Task 17: implementer DONE 17909a8 (pre-step) + 6da9580; reviewer (opus) dispatched
Task 17: reviewer a3ad13610828bcd0e (opus): Needs fixes — 1 Important (time-control minutes float check rejects valid seconds / locks tab)
Task 18: TestSmokeAdmin written by sonnet (a46246a82e97a7f01), full smoke on monarch-p4 PASS (after clearing rl:*), committed 84449c5
Task 17: fix round 1/5 (1 Important + 7 minor, commit 2db9e3b); re-review Approved
Task 17: minor (deferred/folded): setQueryData key lacks transport (no-op) — folded into browser-bug fix; draft test can't fail; default toggle locks both ways; saved rewards look empty if listItems fails
Task 17: complete (commits 44b4622..2db9e3b, review clean)
Task 18: BROWSER BUG found on monarch-p4: hard load of /admin/users or /admin/games → "Đã có lỗi" (requireAuth fetchQuery(getMe) rejects with CancelledError when the shared query is cancelled). Fix dispatched to sonnet (Task 12 implementer).
Task 18: CancelledError fix 6c255e1 — browser re-check: hard load of /, /users, /games OK; walkthrough of all 9 areas OK on monarch-p4 (data from smoke visible; replay Qh4# correct; audit shows smoke actions)
Task 18: browser UI issues → fix dispatched: "Xoá thể thức N" button text stacks vertically (settings Ván đấu tab); replay Home/End/arrow keys only work when board focused
Task 18: UI fixes 7b5c582 browser-verified (icon delete buttons; replay keys global)
Task 18: at 7b5c582: make gen idempotent (clean); make test PASS (go all ok; admin 109, web 189, api 3). Whole-branch reviews (opus backend + frontend) dispatched
Task 18: frontend whole-branch review (opus a65e28d6c88ec783e): Needs fixes — 1 Important (admin can't change another admin's role in UI; conflicts with Task 4 ruling/owner answer 1 → follow ruling) + 7 browser-class minors; fix dispatched (sonnet)
Task 18: backend whole-branch review (opus ae2bf9ccfb0df93ea): Ready to merge; 4 minors to fix before merge → dispatched (sonnet)
Task 18: frontend whole-branch fix 670de74 (admin→admin role change, chart tooltips, formatDateTime, button nowrap, color-scheme, dialog focus/backdrop, query-client retry + getMe invalidation); re-review Ready to merge
Task 18: followups added: extra getMe on wrong password; renderAdmin should use createQueryClient; wide tables need overflow-x-auto
Task 18: backend whole-branch fix b736985 (LiftOpenBans until>now, 00007 indexes, smoke wait 20s, MarkEmailVerified @at) — controller-verified; 00007 down/up on monarch-p4 OK; smoke: 4 suite tests PASS + TestSmokeAdmin PASS (rl:* cleared between)
Task 18: final at b736985: make gen idempotent; make test PASS (28 Go pkgs ok; admin 115, web 189, api 3); pnpm -r typecheck PASS; monarch-p4 stack torn down (down -v)
Task 18: docs written by opus (followups, roadmap, phase-2/3 followups, handover) — committed by controller
Task 18: complete — phase 4 done, awaiting merge by parent session
```
