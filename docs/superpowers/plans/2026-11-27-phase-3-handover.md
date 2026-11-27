# Giai đoạn 3: ghi chú bàn giao và nhật ký phán quyết

> **Trạng thái (cập nhật 2026-11-27): thực thi xong, chờ review cuối.** 13 task đã có commit trên branch `feature/quandh/matchmaking_community`; việc còn lại là review cả branch, rồi hỏi chủ dự án trước khi merge vào `develop`. Việc tồn đọng: `2026-11-27-phase-3-followups.md`. Phần dưới là ghi chú bàn giao lúc dừng ban đầu.

- **Ngày dừng:** 2026-11-27. Chủ dự án yêu cầu dừng lại sau khoảng 30 phút để bàn giao cho người khác làm tiếp.
- **Worktree:** `.claude/worktrees/matchmaking-community-12bd7a`
- **Branch:** `feature/quandh/matchmaking_community`, tách từ `develop` @ `98753e3`. Lưu ý: `develop` local đang đi trước `origin/develop` vì đã merge `atelier_collection`.
- **Kế hoạch:** `docs/superpowers/plans/2026-11-27-phase-3-matchmaking-community.md`

## Đã xong

1. Khảo sát code giai đoạn 2:
   - realtime: hub, presence, bus, ws;
   - game: phòng, nước đi, thao tác ván, kết thúc ván, sweeper, abandon watcher;
   - settings, rate limit, proto;
   - tài liệu followups.
2. Hỏi và chốt 4 quyết định sản phẩm (ghi ở đầu file kế hoạch):
   - chiếu hết sớm: giữ nguyên;
   - hòa thỏa thuận khi ply < 20: không có XP;
   - Elo: tối đa 3 ván tính Elo mỗi cặp mỗi ngày trên mỗi thể thức;
   - `FOR NO KEY UPDATE`: làm ngay trong giai đoạn 3.
3. Viết xong kế hoạch 13 task. **Chủ dự án chưa duyệt.**
4. Đổi tên branch của worktree từ `claude/matchmaking-community-12bd7a` thành `feature/quandh/matchmaking_community`, theo quy ước trong CLAUDE.md.
5. Cập nhật dòng đầu "Nguyên tắc xuyên suốt" trong roadmap: chủ dự án tự merge `main` và tự push `origin`; vẫn cấm push `openai`.

## Chưa làm (người tiếp nhận làm theo thứ tự)

1. **Gửi kế hoạch cho chủ dự án duyệt.** Riêng mục "Quyết định do người lập kế hoạch tự chốt" cần được xác nhận:
   - đổi hàng đợi khi `JoinQueue` lần hai;
   - ván phòng riêng không được liệt kê nhưng xem được qua link;
   - `GetGame` công khai, riêng ván `waiting` chỉ người chơi xem được;
   - loại người offline khỏi hàng đợi sau 10 giây;
   - bật bảo trì thì xoá hàng đợi;
   - bảng xếp hạng mùa cần ≥ 1 ván;
   - bật/tắt bảo trì bằng CLI.
2. Thực thi bằng `superpowers:subagent-driven-development`:
   - Sonnet viết code từng task, Opus review từng task, Opus review cả branch ở cuối;
   - Haiku dùng khi cần điều tra;
   - ghi các phán quyết vào mục "Nhật ký phán quyết" bên dưới.
3. Chốt giai đoạn:
   - `make gen` idempotent, `make test`, `make dev` + `make seed` + `make smoke` đều phải qua;
   - hỏi chủ dự án trước khi merge vào `develop`;
   - không push `openai`, hỏi trước khi push `origin`.

## Ràng buộc cần nhớ

- **Không sửa `frontend/apps/web/**`.** Một session khác (frontend-web) đang làm phần đó ở worktree riêng. Mỗi task đổi proto phải chạy `make gen` (sinh cả Go và TS trong `frontend/packages/api/src/gen`). Khi merge, branch frontend cần chạy `make gen-ts`.
- **Repo dùng worktree:** memory cũ ghi "code ở root checkout", nhưng vì có session song song nên giai đoạn này làm trong worktree. Không đụng vào checkout gốc.
- **`make smoke` đụng giới hạn đăng ký** (5 lần mỗi giờ theo IP). Muốn chạy lại sớm thì xoá các khoá `rl:*` trong Redis dev.
- **Test flaky đã biết:** `TestSlowConsumerDoesNotBlockOthers` có thể fail khi chạy `-race` dưới tải nặng. Chạy lại riêng gói là qua.

## Điểm đáng chú ý cho người thực thi

Các điểm này phát hiện lúc khảo sát và đã được đưa vào kế hoạch:

- **Thao tác ván khoá dòng quá sớm:** `MakeMove` và `begin()` trong `internal/game/actions.go` gọi `LockGameByID` trước khi kiểm tra chỗ ngồi. Người ngoài vì vậy giữ được khoá dòng, và qua `rejectIfExpired` còn có thể kết thúc một ván đã hết hạn. Task 1 sửa bằng `seatOf` đọc không khoá trước.
- **WebSocket chưa có khách:** `IssueTicket` hiện bắt buộc đăng nhập. Để khách xem ván live (quyết định 12.13), Task 4 thêm vé khách và lệnh `watch_conn` theo `connection_id`, vì lệnh điều khiển cũ chỉ áp theo user.
- **Abandon watcher và presence:** hiện watcher bỏ qua mọi việc khi ply < 2, nên không phát `OpponentPresence` ở hai nước đầu. Task 3 tách hai loại khoá Redis: một khoá cho trạng thái sự kiện (mọi ply), một khoá làm mốc xử thua (chỉ từ ply ≥ 2).
- **Cách phân biệt ván ghép trận:** phòng riêng luôn có `code`. Kế hoạch thêm cột `games.source` (`room`/`queue`) để phân biệt rõ, thay vì dựa vào `code IS NULL`.
- **Màu quân và mặt bàn:** quyết định 12.14 nói ván ghép trận lấy mặt bàn theo bên trắng. `StartMatch` phải chọn màu trước khi lấy loadout.
- **Vòng phụ thuộc giữa package:** `game` không được import `matchmaking`, vì `matchmaking` đã import `game` để gọi `StartMatch`. `game.Deps.Queue` dùng interface `QueueLeaver`.

## Nhật ký phán quyết

- **2026-11-27, review cuối, sửa quy tắc loại người offline khỏi hàng đợi:** loại người chơi chỉ sau khi họ **mất kết nối liên tục 10 giây** (worker nhớ thời điểm thấy offline đầu tiên của từng người trong bộ nhớ leader, xoá khi thấy online hoặc khi rời hàng; leader mới đếm lại từ đầu). Quy tắc cũ "đã vào hàng ≥ 10 giây mà không còn presence" tính từ lúc vào hàng, nên tải lại trang, rớt mạng thoáng qua hay deploy đều loại người đã chờ ≥ 10 giây ở tick kế tiếp. Lý do ban đầu "TTL presence 15 giây là thời gian ân hạn" là sai: đóng socket sạch (hub unregister) xoá presence ngay, không chờ hết TTL. Vẫn không bao giờ ghép người offline.
