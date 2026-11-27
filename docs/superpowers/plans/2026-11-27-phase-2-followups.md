# Giai đoạn 2: việc tồn đọng chuyển sang các giai đoạn sau

> **Cập nhật cuối giai đoạn 3:** các mục gạch ngang (~~...~~) đã được xử lý ở giai đoạn 3. Việc tồn đọng mới của giai đoạn 3 nằm ở `2026-11-27-phase-3-followups.md`.
>
> **Cập nhật cuối giai đoạn 4:** các mục gạch ngang có ghi "giai đoạn 4" đã được xử lý ở giai đoạn 4. Việc tồn đọng mới của giai đoạn 4 nằm ở `2026-11-27-phase-4-followups.md`.

Nguồn: các lượt review từng task của giai đoạn 2 (lõi ván đấu, kinh tế, tiến trình). Không mục nào chặn việc chốt giai đoạn 2. Phân loại theo thời điểm cần xử lý.

## Phải làm trước hoặc ngay đầu giai đoạn 3 (ghép trận, khán giả, BXH)
- **Realtime hub và presence:**
  - ~~`presMu` là mutex toàn cục và `syncPresence` dùng context của `Run` không có timeout, nên Redis treo sẽ chặn đăng ký kết nối mới. Cần timeout khoảng 2 giây hoặc chia stripe;~~ ✅ Đã xử lý ở giai đoạn 3 (timeout 2 giây và chia stripe);
  - ~~`addConnTopics` khi đang tắt đóng bằng mã 1011, nên là 1001;~~ ✅ Đã xử lý ở giai đoạn 3;
  - ~~chưa có assertion cho việc hub làm mới điểm presence (≈ now + `PresenceTTL`).~~ ✅ Đã xử lý ở giai đoạn 3.
- **Phát hiện mất kết nối (abandon watcher):**
  - ~~chưa kiểm tra lại trạng thái online ngay trước khi xử thua, snapshot cũ giữa nhiều instance có thể gây nhấp nháy;~~ ✅ Đã xử lý ở giai đoạn 3;
  - ~~khoá offline còn sót khi ván kết thúc ở nơi khác;~~ ✅ Đã xử lý ở giai đoạn 3;
  - ~~`markOnline` và `markOffline` xử lý lỗi không nhất quán;~~ ✅ Đã xử lý ở giai đoạn 3;
  - ~~mỗi tick gọi Redis 2 lần cho mỗi người chơi, nên gom lại;~~ ✅ Đã xử lý ở giai đoạn 3 (gom batch);
  - ~~khối replay lặp 4 lần, cần tách `replayMoves`.~~ ✅ Đã xử lý ở giai đoạn 3.
- ~~**Sweeper:** ván "độc" làm kẹt cả batch quét, cần backoff theo ván.~~ ✅ Đã xử lý ở giai đoạn 3.
- ~~**Proto:** `admin_game.proto` (4 message) và `report.proto` thiếu rule `uuid` cho `game_id` (report cần `IGNORE_IF_ZERO_VALUE`). Làm khi hai service này được hiện thực.~~ ✅ Đã xử lý ở giai đoạn 3.
- **Lõi cờ (`Board`):** (chưa xử lý ở giai đoạn 3) vẫn nhận nước đi sau khi hoà do lặp thế hoặc 50 nước (tầng ván phải tự kiểm trạng thái); nên lưu kết quả cuối ngay trong `Board`.
- ~~**Mùa:** `Run` của chuyển mùa chờ đủ một chu kỳ mới chạy tick đầu.~~ ✅ Đã xử lý ở giai đoạn 3 (chạy tick đầu ngay).

## Từ review cuối giai đoạn 2
- ~~**Phải làm trước giai đoạn 4 (`AnnulGame`):** chuyển `LockGameByID`, `LockGameByCode`, `LockExpiredGame`, `LockUserRow`, `LockUser` và `LockSeasonUsers` sang `FOR NO KEY UPDATE`. Nếu không, `AnnulGame` (games rồi users) sẽ đua với worker tiến trình (users rồi khoá chìa khoá chia sẻ FK trên games) và gây deadlock.~~ ✅ Đã xử lý ở giai đoạn 3 (Task 1).
- ~~**Trước khi chạy nhiều instance:** abandon watcher cần leader lock (spec nền tảng §6 yêu cầu worker dùng leader lock).~~ ✅ Đã xử lý ở giai đoạn 3.
- ~~**Khoá và giới hạn tốc độ:** người không chơi vẫn lấy được `FOR UPDATE` trên bất kỳ dòng `games` nào trước khi kiểm tra chỗ ngồi; `MakeMove`, `Resign`, `RespondDraw`, `Abort`, `GetGame` chưa có rate rule theo người dùng.~~ ✅ Đã xử lý ở giai đoạn 3.
- **Câu hỏi sản phẩm cho chủ dự án** (✅ chủ dự án đã trả lời ngày 2026-11-27, đã xử lý ở giai đoạn 3):
  - ~~ván xếp hạng còn nằm trong outbox khi mùa đóng sẽ mất điểm rank (spec §5.4 đã chấp nhận);~~ Trả lời: đã chấp nhận hành vi này, giữ nguyên;
  - ~~chiếu hết nhanh (ply < 20) bỏ qua anti-farm cho điểm, XP và rank;~~ Trả lời: giữ nguyên, vẫn được điểm thắng, XP và rank;
  - ~~hòa thỏa thuận ngay lập tức vẫn cho mỗi bên 20 XP;~~ Trả lời: hòa thỏa thuận khi ply < 20 thì không bên nào được XP (đã làm);
  - ~~phòng riêng xếp hạng chưa có anti-farm cho Elo.~~ Trả lời: mỗi cặp tối đa 3 ván tính Elo mỗi ngày (giờ Việt Nam) trên mỗi thể thức, áp cho cả phòng riêng lẫn ghép trận, admin chỉnh qua `elo_daily_games_per_opponent` (đã làm).

## Phải làm trước khi mở public (giai đoạn 5–6)
- **Dữ liệu và migration:**
  - `TRUNCATE` bypass được trigger append-only, cần thêm trigger `BEFORE TRUNCATE` mức statement;
  - thiếu CHECK `>= 0` cho `ply`, `white_ms`/`black_ms`, `game_moves.ply`, `ratings.games`, `season_ranks.games` và CHECK `ends_at > starts_at` cho `seasons`;
  - `game_moves` có `ON DELETE CASCADE` ngoài brief và không đồng bộ với FK của `rating_changes`;
  - cận `1<<31` lệch một đơn vị so với `int32`.
- **Kinh tế và tiến trình:**
  - `UpdateUserLoadout` dùng `now()` của SQL, trái ràng buộc đồng hồ tiêm vào (account cần nhận `now func`);
  - `UpsertRewardGrant` khi cấp lại vẫn giữ `granted_at` cũ;
  - `SumPointsSince` và cửa sổ anti-farm không có cận trên;
  - `LockSeasonUsers` khoá `FOR UPDATE` trên diện rộng, cân nhắc `FOR NO KEY UPDATE`, chỉ khoá người đủ điều kiện hoặc chia batch.
- **Worker tiến trình:**
  - ~~khi tắt server, vòng xử lý đốt lượt thử lại (cần `break` khi `ctx.Err()` và bỏ qua `recordFailure` lúc bị huỷ);~~ ✅ Đã xử lý ở giai đoạn 4 (Task 10, `TestWorkerStopsOnCancel`);
  - backoff dùng số lần thử cũ;
  - ~~`FailProgressionOutbox` thiếu bộ lọc `processed_at IS NULL`;~~ ✅ Đã xử lý ở giai đoạn 4 (Task 10);
  - `DeferProgressionOutbox` lỗi cũng đốt một lượt thử.
- **Sự kiện `ProgressionUpdated`:** `RankDelta` đang là `-delta` thay vì mức thay đổi thực sau khi kẹp sàn.
- **Cấu hình:** ~~`time_controls` chấp nhận `{0,0}` và trùng lặp; `level_rewards` chấp nhận `null` trong khi `season_rewards` thì không;~~ ✅ Đã xử lý ở giai đoạn 4 (Task 9: từ chối `{0,0}`, thể thức trùng, `level_rewards` `null` và level trùng). Còn lại: `Apply` không từ chối `Delta == 0`.
- **Thể thức bảo vệ:** `NewStore` nhận logger nil sẽ panic; `Get` trả slice `TimeControls` dùng chung với cache, caller sửa được; mutex giữ qua truy vấn DB (chấp nhận đánh đổi, ghi lại để biết).
- **Invalid `Result`** trong tính XP rơi vào nhánh thua, nên báo lỗi.

## Có thể làm bất cứ lúc nào (chất lượng code và test)
- **Test hạ tầng và app:**
  - `Run` chỉ lọc `context.Canceled`, chưa lọc `DeadlineExceeded`; test dùng `sleep 100ms` trước khi huỷ;
  - `testenv.NewClock` không chuẩn hoá về UTC và chưa có test cho đồng hồ; `StartAPI` lặp giá trị mặc định; alias handler trong `main.go`.
- **Test realtime:**
  - `TestSlowConsumerDoesNotBlockOthers` là test flaky đã biết, có thể fail khi chạy `-race` dưới tải nặng (chạy lại riêng gói thì qua);
  - `TestTicketSessionCheckAgainstDB` là wrapper thừa, bỏ qua lỗi của `Issue`, thiếu ca phiên hết hạn;
  - `TestJoinDuringTopicLookupIsNotLost` dựa vào `sleep 300ms`, không retry;
  - test hai tab dựa vào `sleep 200ms`.
- **Test migration và catalog:**
  - `TestMigrationsUpDown` trùng với `TestMigrationsUpDownUp` của testenv, chưa assert `current_game_id` bị xoá;
  - test append-only chỉ kiểm `err != nil`, chưa kiểm thông điệp;
  - test migration down của giai đoạn tiến trình chỉ kiểm 3/6 bảng, chưa kiểm cột bị xoá.
- **Test lõi cờ và đồng hồ:**
  - thiếu ca đồng hồ: elapsed âm bị kẹp, ván không giới hạn ở ply 1, K tại (2400, 29 ván);
  - `rules_test.go` bỏ qua lỗi của `Apply`;
  - `fromFEN` nằm trong file production, nên chuyển sang file test;
  - lặp thế chỉ so băm Zobrist, chưa so đầy đủ khi trùng băm; thư viện bỏ qua quân bị ghim ở en passant nên có thể sót threefold hiếm (cần ghi chú);
  - comment `Ply()` không chính xác.
- **Test ván và worker còn thiếu:**
  - ván hết giờ: test cờ báo hết giờ thiếu assertion `GameEnded` và không có `MoveMade`; chưa test `MsgGameNotActive`, lapse của lời xin hòa, kết thúc bằng hòa, ratings trong `rating_changes`;
  - sweeper: assertion còn yếu; test đồng thời hiếm khi chạm nhánh SKIP LOCKED, các nhánh hết hạn của `RespondDraw`, `Abort` và đen ở ply 1 chưa có test; RPC của người không chơi trên ván đã hết hạn kết thúc ván (mã lỗi phụ thuộc thời điểm); `Abort` sau hạn chót trả lỗi dù ván đã bị huỷ;
  - abandon: test cả hai offline ở ply 2 không phân biệt được quy tắc bên đang đi (cần biến thể ply 3), thiếu test hòa khi không thể chiếu hết;
  - test join: `TestCreateJoinRoom` còn nhiễu; thiếu ca phòng hết hạn (`NotFound`) và người chưa xác minh vào phòng rated; `NormalizeCode` chưa nêu rõ tập khoảng trắng; tra user theo kiểu N+1;
  - `GameStarted` chưa assert topic `user:`; assertion yếu cho hòa không điểm và không có `PointsChanged`; replay thừa ở `agreeDraw`/decline/abort và còn biến `err` thừa;
  - tiến trình: bước cấp lại trong `finish_test` chưa assert gì, đường thử lại chưa test, `me()` đọc user hai lần; thiếu ca Dec sang Jan, agreement ply < 20 cho XP, retry khi có người tham gia mới, chuyển mùa nhiều tháng, Q/R không phát sự kiện, đường hoãn và hết lượt thử; comment lệch (`TestClosedSeasonWithoutActive`, thứ tự khoá của `apply()` thiếu `seasons`, `xpDelta == 0` bỏ qua level);
  - cửa hàng và settings: `Items[0]` chưa kiểm độ dài, bỏ qua lỗi `Scan`, email của `NewPlayer` suy ra từ tên chưa làm sạch, `items_test` truy vấn trực tiếp thay vì `ListCatalog`, test mặc định chỉ kiểm `len`, assertion bản sao một phần, bỏ qua lỗi `Get`.
- **Đặt tên và cấu trúc:**
  - hàm múi giờ VN trùng lặp, nên dùng lại `points.DayStartVN` (ở Task 15 đã dự kiến);
  - `minWinPoints` đặt sai tên (thực chất là ngưỡng ply); vị trí `outcome_test`;
  - tham số `min` che hàm dựng sẵn, alias `column_1` của sqlc;
  - `LevelForXP` lặp O(√xp);
  - doc của gói progression nói "thuần" nhưng import `settings`.
- **Quy trình TDD:** một số task chỉ có RED dạng lỗi biên dịch; nên ưu tiên RED bằng assertion thật ở các task sau.
- **Smoke test:** `register:ip` giới hạn 5 lần/giờ nên một lượt `make smoke` (3 tài khoản) chỉ chạy được khoảng một lần mỗi giờ; muốn chạy lại sớm phải xoá các khoá `rl:*` trong Redis dev.
