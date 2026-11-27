# Giai đoạn 4: việc tồn đọng chuyển sang các giai đoạn sau

Nguồn: các lượt review từng task (Task 1–17), lượt chạy smoke và kiểm bằng trình duyệt ở Task 18, và hai lượt review cả branch (backend, frontend) của giai đoạn 4 (commit `fe72ab0..HEAD` trên `feature/quandh/admin_console`). Không mục nào chặn việc chốt giai đoạn 4. Các mục review cả branch yêu cầu "sửa trước khi merge" đã xử lý nên không ghi lại ở đây. Việc tồn đọng của giai đoạn 2 và 3 mà giai đoạn 4 đã xử lý được gạch ngang trong `2026-11-27-phase-2-followups.md` và `2026-11-27-phase-3-followups.md`.

## Quyết định của chủ dự án (2026-11-27)
Năm câu hỏi của bản trước đã được trả lời. Hiện thực trên branch `feature/quandh/phase4_decisions`.

1. **Admin thao tác trên chính mình** (`AdjustPoints`, `ResetRating`, `VerifyUserEmail`): được phép, giữ nguyên, vẫn ghi audit. Không đổi code.
2. **`RetryOutbox` trên dòng chưa lỗi** (`attempts < 10`): trả `FailedPrecondition` (`MsgOutboxNotFailed`). Dòng không bị đổi, không ghi audit. App admin vốn chỉ hiện nút "Thử lại" cho dòng đã lỗi. Commit `f3e066d`.
3. **Ván bị annul không tính vào `daily_win_points_cap`** và biểu đồ "điểm phát ra". Hai query bỏ dòng `game_win` nào có dòng `annul` cùng user và cùng `ref`. Migration `00008_annul_rules` thêm partial index `point_transactions_ref_idx` (trên `ref`, với `reason` là `game_win` hoặc `annul`). Commit `46f50fa`.
4. **Annul sau `ResetRating`:** bỏ phần hoàn Elo cho người có `ratings.reset_at > games.ended_at`, xét theo thể thức của ván. Điểm và dòng outbox tiến trình vẫn xử lý như cũ. Audit annul ghi `rating_not_reverted` (user → `delta` không hoàn). Cột `ratings.reset_at` thêm ở `00008_annul_rules`, `ResetRating` đặt cột này. Commit `46f50fa`.
5. **Xoá tài khoản = xoá mềm** (`users.deleted_at`, migration `00009_soft_delete_users`). Commit `ea700dd` (backend) và `80ffa22` (app admin).
   - RPC `AdminUserService.DeleteUser`/`RestoreUser`, chỉ vai trò admin. Lý do bắt buộc. Audit `user.delete`/`user.restore`. Quy tắc `canActOn` như khoá: không với chính mình, chỉ với vai trò thấp hơn. Xoá lại tài khoản đã xoá (hoặc khôi phục tài khoản chưa xoá) trả `FailedPrecondition`.
   - Khi xoá: thu hồi mọi phiên, đóng socket, gỡ khỏi hàng đợi. Khôi phục không mở lại phiên cũ, người chơi đăng nhập lại.
   - Tài khoản đã xoá: không đăng nhập được (trả như sai thông tin); quên mật khẩu im lặng; phiên bị từ chối; realtime coi như bị khoá; ẩn khỏi bảng xếp hạng; hồ sơ công khai trả `NotFound`; báo cáo coi như người không tồn tại.
   - Tên trong ván hiện "Tài khoản đã xoá", avatar `pawn`, id giữ nguyên.
   - Admin vẫn tìm và xem được. `ListUsers` có bộ lọc `deleted_only`; danh sách và hồ sơ có nhãn "Đã xoá".
   - Người chơi tự xoá tài khoản: chưa làm (xem mục dưới).

## Điểm còn mở sau các quyết định trên
Các điểm do implementer tự chọn, cần chủ dự án xác nhận hoặc làm tiếp:
- Màn admin xem ván cũng hiện "Tài khoản đã xoá" thay vì tên thật. Admin muốn biết là ai phải mở hồ sơ theo id.
- Bảng xếp hạng cache trên Redis 60 giây, nên tài khoản vừa xoá có thể còn hiện khoảng 1 phút.
- Xoá tài khoản không huỷ ván đang chơi. Người bị xoá mất socket, nên ván dự kiến kết thúc theo luật mất kết nối hoặc hết giờ (chưa có test riêng).
- Tên hiển thị của tài khoản đã xoá vẫn bị giữ (ràng buộc unique), người khác không lấy được tên đó.
- Người chơi tự xoá tài khoản chưa có (cần RPC phía `AccountService`, xác nhận bằng mật khẩu và UI ở app web).
- Bước xoá/khôi phục trong `TestSmokeAdmin` mới compile-check, chưa chạy với stack thật.

## Sản phẩm và UX (app admin)
- Đăng nhập lại (kể cả khi phiên hết hạn giữa chừng) luôn về trang chủ, mất `?next`.
- Nút "Xem audit log" ở hồ sơ lọc theo **actor**, nên với player luôn rỗng. Cần thêm lọc theo target (`target_type = user`, `target_id`).
- Bộ lọc danh sách (người dùng, ván, audit), tab đang mở của hồ sơ và actor của audit chưa nằm trên URL; debounce lúc mount đặt lại trang về 1.
- Đổi tab ở trang Cài đặt mất bản nháp chưa lưu (chỉ panel đang mở được mount).
- Trang chi tiết ván chỉ tự làm mới khi ván `ACTIVE`; ván `WAITING` không được theo dõi. Chưa có link sang hồ sơ hai người chơi.
- Hàng bảng: không mở tab mới bằng cmd/middle-click; bấm trong lúc bôi đen chữ vẫn chuyển trang.
- Báo cáo: nút "Khoá người này" vẫn hiện khi target đã bị khoá; cột "Chi tiết" không giới hạn số dòng.
- Cài đặt thưởng: nếu `ListItems` lỗi, các ô chọn vật phẩm đã lưu trông như rỗng.
- Cửa hàng: công tắc bật/tắt của vật phẩm mặc định bị khoá cả hai chiều (vật phẩm mặc định đang tắt cũng không bật lại được từ UI).
- Bảng rộng có thể tràn ngang vì nút `nowrap`; nên bọc `Table` trong `overflow-x-auto`.
- PGN xuất ra có `Site` luôn là `"?"`.

## Ngữ nghĩa audit và dữ liệu
- `SetMaintenance`/`SetBanner` ghi audit trong transaction riêng sau khi `Controller` ghi settings. Nếu ghi audit lỗi thì thay đổi đã áp nhưng không có audit, và gọi lại thành no-op. Hướng sửa: cho `Controller` nhận hook để audit trong cùng transaction.
- Lệnh CLI `api system maintenance|banner` (actor `uuid.Nil`) không ghi audit.
- Ghi chú xử lý báo cáo bị lưu hai lần trong audit (`after.note` và `reason`).
- `RevokeUserSessions` ghi audit cả khi `revoked: 0` (cố ý, vì vẫn đóng socket); cần thống nhất với quy tắc "không đổi gì thì không audit".
- Audit lỗi sau khi `Controller` ghi được log hai lần; `jsonValue` (đọc `before`/`after`) lặng lẽ fallback khi JSON hỏng.

## Gia cố backend
- **Validate và phân quyền:**
  - `reason` chỉ toàn khoảng trắng vẫn qua `min_len: 1`, cần trim phía server; chưa có test `reason` rỗng;
  - protovalidate chạy trước interceptor phân quyền admin, nên player gửi request admin sai định dạng nhận `InvalidArgument` thay vì `PermissionDenied` (handler vẫn không chạy).
- **Khoá tài khoản và hàng đợi:** `JoinQueue` sát thời điểm commit lệnh khoá có thể vào hàng đợi sau `Queue.Leave`; matchmaker nên bỏ qua người đang bị khoá khi ghép.
- **Chỉ mục và hiệu năng:**
  - chuỗi thống kê chưa có chỉ mục theo khoảng thời gian cho `games.ended_at` và `point_transactions.created_at` (`users.created_at` đã thêm ở `00007`);
  - tìm theo tên trong `AdminListGames` dùng `EXISTS … ILIKE` cho từng dòng, `ListUsers` chưa có chỉ mục trigram;
  - hàng đợi báo cáo `open` sắp xếp bằng `CASE` nên không dùng được chỉ mục;
  - ~~`ListGameWinTransactions` quét sổ điểm (cần partial index trên `ref`);~~ ✅ đã có `point_transactions_ref_idx` (migration `00008_annul_rules`);
  - `ListGames` gọi `loadPlayers` theo từng dòng.
- **Snapshot:** `ListUsers`, `ListGames`, `ListReports` (đếm và danh sách) và `GetUser` không đọc cùng một snapshot (chấp nhận được cho màn admin, ghi lại để biết).
- **Nhiều instance:**
  - "người online" đếm khoá presence bằng `SCAN` (đủ cho 2.000 kết nối); khi lớn hơn cần bộ đếm riêng;
  - `recordFailure` của worker tiến trình dùng `attempts` cũ khi nhiều replica cùng xử lý;
  - `GetSystemStatus` ngay sau `SetMaintenance` có thể đọc cache 5 giây cũ ở instance khác;
  - `StatsWorker` tự dựng `realtime.Bus` riêng (theo kế hoạch), nên dùng chung bus của app.
- **Gộp code:**
  - logic kẹp phân trang lặp 5 nơi (`admin.effectivePage` không kẹp 50), `likePattern` lặp 2 nơi, mapper `UserSummary` lặp 3 nơi (account, audit, leaderboard): tách package lá dùng chung;
  - `rank()` và `roleRank()` trong package admin dùng hai thang khác nhau; biến `min` che hàm dựng sẵn trong `authz.go`;
  - `vnLoc` trùng `points.vn`; 4 nhánh metric chép tay trong `GetTimeSeries`; `report.tsProto` trùng helper của `admin`;
  - `SetUserRole` đọc user thừa một lần trước transaction; phần `after` trong audit của `BanUser` dựng tay, lặp `banStateOf`; `RevokeAllUserSessions` có hai tham số thời gian trùng nhau;
  - doc comment của `UpdateItem` đã cũ; helper test `twoRewardOnly` không kiểm số dòng và `rows.Err`.

## Frontend (`apps/admin`)
- **Chữ tiếng Anh hoặc mã nội bộ:**
  - audit: tiêu đề cột "Action", lựa chọn "Mọi action", hiện mã action thô; outbox: cột "Loại" hiện `kind` thô;
  - `errorMessage` có thể hiện "HTTP 400/404" khi Caddy trả lỗi không phải Connect (cần áp kiểm ASCII cho mọi mã lỗi);
  - các nhãn "Dashboard", "Audit log", "Annul", "Reset Elo", "Live", "Rated" đang theo đúng chữ của kế hoạch; cần chốt có Việt hoá không.
- **Accessibility:**
  - `Tabs` thiếu `aria-controls` và điều hướng bằng phím mũi tên;
  - `<tr>` focus được nhưng không có `role`;
  - các ô nhập trên từng hàng của Cửa hàng có nhãn giống hệt nhau;
  - biểu đồ không có phần mô tả bằng chữ;
  - `errorComponent` của layout che mất sidebar;
  - phím Tab có thể rời hộp thoại khi đang chờ xác nhận.
- **Phiên và cache:** nhập sai mật khẩu gây thêm một lần `getMe` (bỏ invalidate cho mutation của `AuthService`).
- **Gộp code:**
  - `REASON_LABEL` (user-detail, reports-page), `Field` (user-detail, game-detail), màu và trục biểu đồ bị lặp;
  - tính giờ Việt Nam và parse ngày lặp ở ban-dialog, dashboard, audit: tách `lib/vn-time.ts`;
  - debounce 300 ms lặp 3 nơi (tách `useDebounced`); mẫu invalidate nên có helper;
  - `MAX_ATTEMPTS` chép tay từ hằng số backend;
  - export không dùng: `blitzRating`, `MAX_REASON`, `NAV`, `initialInts`.
- **Bundle:** một chunk duy nhất 1,2 MB (346 KB gzip), `chess.js` nạp ngay (~24 KB gzip): nên lazy-load theo route.

## Test và smoke
- **Backend:**
  - assertion còn yếu: Down của `TestMigration00007`, các ca "được phép" của `TestUserWriteAuthz` chỉ kiểm "không bị từ chối", kiểm hoàn điểm khi `n > 1` trong `TestAnnulConcurrent`, chưa test `AbortGameResponse` có `code`;
  - chưa có unit test auth cho thứ tự "kiểm khoá trước khi kiểm thu hồi/hết hạn";
  - chưa test payload audit của `progression.retry` và lọc chỉ theo `target_type`; chưa có test mức progression cho chốt bỏ qua ván đã annul; chưa có test mức ván cho "ván đang chạy giữ cài đặt cũ" (đang dựa vào `Store`);
  - test `ListUsers` thiếu ca page 0, dấu `\` trong query, lý do khoá bị ẩn khi khoá đã hết hạn; fixture còn dùng `now()` của SQL;
  - nhiễu nhỏ: `annul_test` còn đoạn quét version thừa, helper `equalIDs`, test tên rỗng bị lặp, assertion đếm audit thừa, chưa assert thứ tự giữa các `kind` ở `ListItems`, chưa assert `note` trong payload audit báo cáo.
- **Frontend:**
  - test debounce dùng đồng hồ thật trong `waitFor` 1 giây (đã thấy flaky một lần); `audit.test` chờ cố định 400 ms cho kiểm phủ định; `auth.test` chờ cố định 10/50 ms;
  - chưa test hộp thoại reset Elo, xác minh email, đăng xuất mọi phiên; banner lỗi khi làm mới và `followLatest` của trang ván;
  - test bản nháp cài đặt không thể fail; test hộp thoại audit fallback về `document.body` khi không tìm thấy tên;
  - `renderAdmin` dùng `QueryClient` trơn, nên dùng `createQueryClient` và thêm test bảo vệ cho phiên bị thu hồi giữa chừng.
- **Smoke:**
  - `register:ip` giới hạn 5 lần/giờ, nên chạy lại smoke trong cùng giờ phải xoá khoá `rl:*` trong Redis của stack đó;
  - `TestSmokeAdmin` giả định `win_points = 10`, nên so điểm trước/sau thay vì so hằng số;
  - bước `GetSystemStatus` ngay sau `SetMaintenance` sẽ flaky khi có hơn một replica.
- **Quy trình TDD:** Task 1, 9, 12 có RED chỉ ở dạng lỗi biên dịch hoặc viết code trước test (RED dựng lại bằng mutation); các giai đoạn sau nên giữ RED bằng assertion thật.

## Ghi chú khi merge
- **Proto:**
  - file mới `admin_progression.proto`; mọi `admin_*.proto` đã đổi; `report.proto` thêm `handled_by = 10`, `note = 11` ở cuối `Report` (tương thích wire, dùng chung với `ReportService` của người chơi);
  - không đụng `game.proto` và `account.proto`;
  - sau khi merge chạy `make gen` (Go và `frontend/packages/api/src/gen`), rồi kiểm `git diff --exit-code`.
- **Xung đột dự kiến với `develop`** (`develop` local đã đi từ `8e5a8eb` tới `4a7f234`):
  - `backend-go/internal/game/service.go`, `ListMyGames`: hai hunk sát nhau (phân trang ở đây, `loadOutcomes` ở develop), giữ cả hai;
  - `backend-go/internal/apperr/apperr.go`: develop đã bỏ `MsgVerifyForRated`, nhận bản bỏ;
  - `proto/monarch/v1/common.proto` và `common.pb.go` (`GameOutcome`): lấy proto của develop rồi sinh lại;
  - `results.go` ở develop đã bỏ qua ván bị annul; `GetGame` của admin không trả `outcome`;
  - migration `00007_admin.sql` nối tiếp `00006`, develop chưa có `00007`.
- **Thay đổi hành vi:**
  - người bị khoá có phiên đã thu hồi hoặc hết hạn nhận `PermissionDenied` kèm lý do (trước đây là `Unauthenticated`); app web phải xử lý `AccountBanned`/`PermissionDenied`;
  - validate cài đặt chặt hơn: dòng `settings` đã lưu mà nay không hợp lệ sẽ lặng lẽ về giá trị mặc định (có log cảnh báo), nên kiểm bảng `settings` của từng môi trường trước khi deploy;
  - `FailProgressionOutbox` bỏ qua dòng đã xử lý; worker tiến trình dừng batch khi context bị huỷ và không đốt lượt thử;
  - ván bị annul có `result = NULL`, `termination = annulled` (app web đã hiện "ván bị hủy kết quả");
  - `system.NewController` nhận thêm logger (caller ở `app.go` và `cmd/api/system.go` đã sửa).
- **Deploy:** image proxy đã build cả admin lẫn web và phục vụ `/admin` qua Caddy (`handle_path`, basepath, CSP đã kiểm), không cần đổi cấu hình deploy.
