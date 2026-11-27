# Giai đoạn 3: việc tồn đọng chuyển sang các giai đoạn sau

> **Cập nhật cuối giai đoạn 4:** các mục gạch ngang (~~...~~) đã được xử lý ở giai đoạn 4. Việc tồn đọng mới của giai đoạn 4 nằm ở `2026-11-27-phase-4-followups.md`.

Nguồn: các lượt review từng task của giai đoạn 3 (ghép trận, bảng xếp hạng, khán giả, báo cáo, bảo trì). Không mục nào chặn việc chốt giai đoạn 3. Phân loại theo thời điểm cần xử lý. Việc tồn đọng của giai đoạn 2 đã xử lý hay chưa: xem `2026-11-27-phase-2-followups.md`.

## Ghi chú cho frontend (giai đoạn 6, và branch frontend đang làm)
- Branch frontend cần chạy `make gen-ts` khi merge, vì giai đoạn 3 đổi proto (ghép trận, bảng xếp hạng, xem ván, báo cáo, hệ thống).
- `IssueTicket` không có phiên hợp lệ sẽ cấp vé khách. Cookie cũ hoặc đã bị thu hồi **không báo lỗi** mà lặng lẽ hạ xuống vé khách; frontend nhận biết qua `Hello.guest = true` (trường mới, số 3) và nên coi đó là phiên đã hết hạn.
- `MatchFound`/`GameStarted` kết thúc trạng thái hàng đợi trên client (server không gửi thêm `QueueStatus{in_queue:false}` cho ván ghép được), nên client phải tự xoá trạng thái tìm trận khi nhận hai sự kiện này.
- `WatchGame` trả OK không đảm bảo sẽ nhận được sự kiện: hub bỏ qua lệnh khi vượt giới hạn 3 ván mỗi kết nối (ván đã kết thúc tự giải phóng chỗ qua `unwatch_topic`) hoặc khi `connection_id` không khớp danh tính. Lệnh được áp bất đồng bộ, nên cần chờ một chút (hoặc dựa vào `GetGame` lấy trạng thái đầu) trước khi trông chờ `MoveMade`.
- Khách thấy được ván live (`ListLiveGames` chỉ liệt kê ván ghép trận), `GetGame` công khai; ván `waiting` chỉ người chơi xem được.

## Phải làm trước hoặc ngay đầu giai đoạn 4 (Admin)
- ~~**`AnnulGame`:** `CountPairRatedGamesSince` (chống farm Elo) phải loại các `rating_changes` của ván đã bị annul khi `AnnulGame` hoàn tác Elo, nếu không ván bị huỷ vẫn tính vào hạn mức 3 ván mỗi cặp mỗi ngày.~~ ✅ Đã xử lý ở giai đoạn 4 (Task 6, `TestAnnulFreesPairQuota`).
- **`AdminSettingsService`:** ~~gọi lại `system.Controller` (đã có cho CLI `api system …`) để bật/tắt bảo trì và banner.~~ ✅ Đã xử lý ở giai đoạn 4 (Task 9: `SetMaintenance`/`SetBanner`).
  - lệnh CLI chạy ở tiến trình riêng nên `Invalidate` không tới được cache của API, trễ tối đa 5 giây sau khi bật bảo trì; cân nhắc invalidate khi phát `Announcement` hệ thống;
  - `Controller.now` chưa dùng; ~~`log` đang gán cứng `slog.Default`~~ ✅ đã tiêm logger ở giai đoạn 4 (Task 9);
  - CLI `maintenance off --message` giữ nguyên thông điệp cũ, `on` không kèm thông điệp lưu chuỗi rỗng; CLI chưa từng chạy end-to-end;
  - ~~thiếu test độ dài nhiều byte (`ệ` × 500/501).~~ ✅ Đã xử lý ở giai đoạn 4 (`TestMaintenanceMessageRunes`).
- ~~**Báo cáo:** người báo cáo không nhất thiết là người chơi trong ván (xác nhận lại ý định sản phẩm); `GetUserByID` tải cả dòng user chỉ để kiểm tra tồn tại.~~ ✅ Đã xử lý ở giai đoạn 4: chủ dự án chốt giữ nguyên (khán giả cũng báo cáo được, câu hỏi 4 của kế hoạch giai đoạn 4); `ReportPlayer` dùng query `UserExists` (Task 7).

## Phải làm trước khi chạy nhiều instance hoặc mở public (giai đoạn 5–6)
- **Worker và leader lease:**
  - tick của worker có thể dài hơn TTL leader (2 giây của ghép trận, 3 giây của abandon), dẫn đến sự kiện presence trùng lặp (kết thúc ván vẫn an toàn nhờ khoá dòng);
  - TTL abandon 3 giây gán cứng trong `app.go`, nên suy ra từ `interval`;
  - pipeline ghi của tick abandon có thể tạo lại khoá presence/offline và publish cho ván vừa kết thúc giữa tick (TTL 24 giờ giới hạn tác hại);
  - dấu offline dùng `SET` thường thay vì `SET NX` (`abandon.go:209`), và `forfeit` đọc lại chỗ ngồi bằng một lần `GetGameByID` thừa.
- **Redis ngừng hoạt động (ghép trận):**
  - khi Redis lỗi, nhánh requeue sau lỗi `Claim` có thể phát `in_queue:false` trong khi mục hàng đợi vẫn còn;
  - Lua của hàng đợi chưa an toàn cho Redis Cluster (cần ghi chú hoặc dùng hash tag);
  - đường commit lỗi của `JoinQueue` gọi `Leave()` có thể xoá một mục cũ của lần vào trước.
- **Bảng xếp hạng:**
  - `LeaderboardRequest.kind` thiếu rule `defined_only` (giá trị 99 bị coi là ELO), nhánh `!ok` trả `InvalidArgument` với `MsgInternal`;
  - chưa test đường Redis hỏng (fallback) và trường hợp không có mùa active; chưa có single-flight khi cache miss;
  - `GetUserByID`, đếm và danh sách ván live không cùng một snapshot (chấp nhận được, ghi lại để biết).
- **Mã trùng lặp:** bản thứ 4 của kiểm tra `BannedUntil`/infinity (`match.go`), nên tách helper dùng chung.

- **Ghép trận, lỗi commit mơ hồ trong `startPair`:** nếu `StartMatch` báo lỗi commit nhưng thực tế đã commit, nhánh requeue-cả-hai đưa hai người về hàng đợi trong khi ván đã tồn tại; tick sau `StartMatch` trả `ErrUnavailable` (họ đang có ván) và `GameStarted`/`MatchFound` không bao giờ được gửi, nên hai người ở trong một ván không được thông báo. Hiếm; hiện chỉ có log, là khoảng hở đã biết.
- **Vé khách:** `IssueTicket` công khai cho phép dựng nhiều kết nối WebSocket khách (30 vé mỗi phút mỗi IP, không giới hạn số kết nối đồng thời). Cần siết ở giai đoạn 5–6 (giới hạn kết nối đồng thời theo IP, giới hạn tổng số khách mỗi instance).
- **Rate limit khách:** `GetGame` 120 lần/phút tính theo IP bị chia sẻ khi nhiều khách đứng sau NAT; xem lại ở giai đoạn 6.

## Có thể làm bất cứ lúc nào (chất lượng code và test)
- **Test ghép trận:**
  - test Requeue chưa assert `JoinedAt` được giữ; test validation của `JoinQueue` chưa kiểm thứ tự kiểm tra;
  - chưa có test cho nhánh "lỗi khác thì requeue cả hai" và ca `Pair` bằng ΔR; có nhánh chết `if ev == nil`, kiểm tra kích thước đặt trong vòng lặp (`worker_test`);
  - người bạn cặp được requeue sau `ErrUnavailable` mất bucket gửi trạng thái định kỳ (có thể im lặng một mốc);
  - test huỷ chưa assert `JoinedAt` gốc; vòng lặp hồ bơi rỗng có thể qua một cách rỗng và nuốt lỗi `Size`; `GameEnded` chỉ kiểm theo id;
  - chưa test việc ván bị backoff không chiếm slot batch (> 50 ván hết hạn).
- **Test realtime và khán giả:**
  - các kiểm tra im lặng chỉ đọc một thông điệp và chỉ so topic nên `TestWatchCap` có thể qua một cách rỗng; cần so cả lý do và đọc đến hết thời gian;
  - chưa assert khách không nhận `UserTopics` (`ws.go:944`); lỗi bị bỏ qua trong `TestUnwatchKeepsPlayerTopic`;
  - test khán giả `sleep 300ms` sau `WatchGame` (rủi ro flaky), nên thay bằng probe-publish rồi poll; chưa có test khán giả đã đăng nhập;
  - có nhánh chết trong `UnwatchGame`, `_ = black`, `isPlayer` bị lặp;
  - độ rộng stripe: công thức lặp giữa `export_test.go` và `hub.go` (thêm helper `presenceStripe(id)`); thời gian chờ stripe không giới hạn nên Redis treo làm chậm hàng chờ (n × 2 giây) và `presenceLoop` tuần tự (N × 2 giây mỗi tick);
  - vệ sinh `realtime_test`: bỏ qua lỗi `Issue` (:954), `<-done` không giới hạn (:983), `c1` không đóng.
- **Test Task 1, 6, 12:**
  - `rollover.go:130-135` comment thứ tự khoá đã cũ sau `FOR NO KEY UPDATE`; `actionTx.seated` luôn true nên các nhánh `!a.seated` ở `requirePlayer`/`Abort` là mã chết;
  - rate rule mới chỉ được test cho `Resign`, nên kiểm theo bảng cho cả bảy rule; `TestRolloverRunTicksImmediately` dựa vào poll theo đồng hồ thật; chưa ghim bằng test lỗi `PermissionDenied` của người ngoài trên phòng `waiting` cho `Resign`/`OfferDraw`/`RespondDraw`;
  - `TestMigration00006` chưa kiểm lại `rating_changes_user_created_idx` sau Up lần hai, và assertion CHECK dùng `LIKE` lỏng;
  - `finish_test` chỉ assert `ratings.games`/delta cho bên trắng ở vài chỗ; helper `ratingChanges` thiếu `t.Helper()`; có dòng trống thừa trong `ratings.sql`;
  - test báo cáo ca cần đăng nhập dựng một người chơi tạm và bỏ qua lỗi cookiejar; các subtest phụ thuộc thứ tự.
- **Test bộ chứa và nhiễu:** Task 7 ghi chú import `queue.go` chưa gom nhóm; Task 5 ghi chú import của `settings_test`.
- **Test bảng xếp hạng:** `TestLeaderboardCache` chờ 300 ms đồng hồ thật (có thể flaky); fixture dùng `now()` của SQL, trái ràng buộc đồng hồ tiêm vào.
- **Smoke test:** `sleep 500 ms` sau `WatchGame` có nguy cơ flaky (lệnh áp bất đồng bộ), nên thay bằng probe-publish rồi poll. `make smoke` giờ đăng ký 5 tài khoản (đúng ngưỡng `register:ip` 5 lần/giờ), nên chạy lại trong cùng một giờ phải xoá khoá `rl:*` trong Redis dev; bảng xếp hạng ở smoke chỉ kiểm không lỗi vì tài khoản mới chưa đủ 10 ván.

## Từ lượt kiểm lại đợt sửa cuối giai đoạn 3
- **Xem ván đúng lúc ván kết thúc:** `WatchGame` kiểm `status = active` rồi mới gửi `watch_conn`. Nếu ván kết thúc giữa hai bước, `unwatch_topic` có thể đến hub trước `watch_conn`, và ván đã xong giữ một suất xem cho đến khi `UnwatchGame` hoặc kết nối lại. Cửa sổ chỉ vài mili giây.
- **Bộ đếm offline của hàng đợi:** khi `List`, `OnlineMany` hoặc `cooldowns` lỗi, tick bỏ qua pool đó và bộ đếm 10 giây của những người trong pool bị đếm lại từ đầu. Hệ quả chỉ là loại người muộn hơn, không ghép sai.
- **Test còn thiếu:**
  - `TestUnwatchTopicKeepsPlayerTopic` chưa gọi `UnwatchTopic`, nên nhánh giữ topic của người đang chơi (`hub.go`) chưa có test;
  - chưa có test nào hỏng nếu bỏ lời gọi `UnwatchTopic` trong `announceEnd` (cần test giải phóng suất xem qua một ván kết thúc thật);
  - `TestOfflineDropCountsFromDisconnect` chờ `ReceiveMessage(context.Background())` không có hạn, nên nếu hỏng sẽ treo đến timeout của `go test`;
  - `TestHelloGuestFlag` có biến `g` thừa;
  - `Controller.announce` khi `store.Get` lỗi sau lúc đã ghi chưa có test (cần store giả).
- **Kế hoạch giai đoạn 3** vẫn ghi luật cũ "offline đã chờ ≥ 10 giây"; luật đúng là mất kết nối liên tục 10 giây (xem nhật ký phán quyết trong ghi chú bàn giao).
