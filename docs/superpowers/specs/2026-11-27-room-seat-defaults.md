# Màu quân theo thứ tự vào phòng, mẫu quân theo từng người

Ngày: 2026-11-27 · Branch: `feature/quandh/room_seat_defaults`

## Yêu cầu (chủ dự án)

1. Phòng tạo bằng mã: người vào trước (người tạo) cầm **trắng**, người vào sau cầm **đen**.
2. Bàn cờ của ván là bàn mặc định của người cầm trắng. Hai người chơi và khán giả thấy cùng một bàn.
3. Quân trắng hiển thị bằng mẫu đã cài của người cầm trắng, quân đen bằng mẫu của người cầm đen
   (cả bộ 3D lẫn 2D). Màu đổi theo thứ tự vào phòng, mẫu giữ theo người.
4. Mẫu mặc định (quân 3D, quân 2D, bàn) lưu ở server.

## Hiện trạng (develop @ 7aff75c)

- `users.loadout_pieces3d / loadout_pieces2d / loadout_board` đã lưu ở server; đổi qua
  `AccountService.SetLoadout`, giao diện ở trang **Bộ sưu tập** (`/bo-suu-tap`) và Cửa hàng.
  2D và 3D đã là hai loại vật phẩm riêng (`pieces2d`, `pieces3d`). Không cần migration.
- `games` lưu ảnh chụp loadout từng bên (`white_pieces3d/2d`, `black_pieces3d/2d`, `board`) và
  proto `Game.loadout` (`GameLoadout`) gửi cho mọi người xem (người chơi, khán giả) qua `GetGame`,
  `GameStarted`, `ListLiveGames`.
- `CreateRoom` cho chọn màu (`preferred_color`, mặc định ngẫu nhiên); bàn của ván luôn là bàn
  của người tạo, kể cả khi người tạo cầm đen. Ảnh chụp loadout người tạo lấy lúc tạo phòng.
- Ghép trận (`StartMatch`): màu theo cân bằng màu 10 ván gần nhất, hoà thì tung đồng xu; bàn là
  bàn của người cầm trắng; quân từng bên theo loadout của người đó. (Đã đổi, xem mục Thiết kế.)
- Web: picker "Mẫu bàn & quân" trong phòng ghi đè hiển thị **phía người xem**, lưu localStorage
  theo người xem, **áp cho mọi ván sau** → người dùng đã chọn một lần sẽ thấy khác người kia mãi.

## Thiết kế

### Backend

- `CreateRoom`: người tạo luôn cầm trắng; `preferred_color` bị bỏ qua (giữ field trong proto để
  không phá client cũ, ghi chú trong proto).
- `JoinRoom`: lúc ván bắt đầu, chụp lại loadout hiện tại của **cả hai** người: bên trắng lấy quân
  3D/2D và **bàn** của người cầm trắng, bên đen lấy quân 3D/2D của người cầm đen. Query
  `StartRoomGame` thêm cột `board`. Phòng cũ còn chờ mà người tạo cầm đen vẫn chạy đúng: bàn theo
  người ngồi ghế trắng (người vào sau).
- Ghép trận: người vào hàng đợi trước cầm trắng (chủ dự án chọn, bỏ cân bằng màu và đồng xu;
  bỏ `RecentColorBalance`, `ChooseWhite`). Bàn là bàn của người cầm trắng; quân mỗi bên theo mẫu
  người đó. `Requeue` giữ `JoinedAt` gốc nên thứ tự vào hàng đợi không đổi khi xếp lại.
- Ảnh chụp trong `games` giữ nguyên suốt ván: đổi mẫu giữa ván áp từ ván sau.

### Web

- Form **Tạo phòng**: bỏ chọn màu, thay bằng dòng giải thích "Bạn cầm quân trắng, người vào sau
  cầm quân đen. Bàn cờ theo mẫu mặc định của bạn."
- Picker trong phòng: **giữ**, đổi thành tuỳ chọn "Chỉ đổi hiển thị phía tôi" **cho riêng ván
  đó** (khoá localStorage có id ván), mặc định "Theo ván" = luật mới. Khoá cũ toàn cục
  `monarch.roomDisplay.<viewer>` bị xoá khi đọc. Có link "Đổi mẫu mặc định" tới Bộ sưu tập.
- Trang **Bộ sưu tập**: thêm đoạn giải thích đây là mẫu mặc định trong ván (quân của bạn hiển
  thị bằng bộ này cho cả hai người và khán giả; bàn dùng khi bạn cầm trắng; đổi giữa ván áp từ
  ván sau).
- Chế độ 2D/3D vẫn là lựa chọn hiển thị của từng người xem (localStorage) — mỗi bên đều có sẵn
  cả bộ 2D lẫn 3D nên ai xem chế độ nào cũng thấy đúng mẫu của chủ quân.

## Ngoài phạm vi

- Không đổi `assets/**`, seed catalog, migration cũ. Không thêm migration.
