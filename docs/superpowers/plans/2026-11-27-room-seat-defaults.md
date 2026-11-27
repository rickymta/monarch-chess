# Kế hoạch: room_seat_defaults

Spec: `docs/superpowers/specs/2026-11-27-room-seat-defaults.md`. TDD: viết/sửa test trước, thấy đỏ, rồi sửa code.

## Backend (`backend-go`)

1. `internal/game/room_test.go`: test người tạo luôn cầm trắng dù gửi `preferred_color`
   BLACK/UNSPECIFIED; người vào sau cầm đen.
2. Test: người tạo đổi loadout (quân 3D/2D, bàn) **sau khi tạo phòng, trước khi có người vào** →
   ván bắt đầu dùng loadout mới; `Game.loadout.board` = bàn của người cầm trắng; quân đen = loadout
   người vào. Dùng `testenv` Grant + SetLoadout.
3. `room.go` CreateRoom: bỏ chọn màu, luôn ghế trắng. JoinRoom: tính `effectiveLoadout` cho người
   tạo và người vào, gán theo ghế; `db/queries/games.sql` StartRoomGame thêm `board = @board`.
   `make gen`.
4. `proto/monarch/v1/game.proto`: ghi chú `preferred_color` bị bỏ qua. `make gen`.
5. Ghép trận: người vào hàng đợi trước cầm trắng (chủ dự án chọn, bỏ cân bằng màu: xoá `ChooseWhite`,
   `RecentColorBalance`); `StartMatch` A = người vào trước; bàn = bàn người trắng; test pair/worker/match.

## Web (`frontend/apps/web`)

6. `lobby/panels/room-cards.tsx`: bỏ chip màu, thêm dòng giải thích; sửa `pages/lobby.test.tsx`.
7. `game/room-display-picker.tsx`: khoá theo (viewer, game id), xoá khoá cũ; nhãn "Hiển thị phía
   tôi", ghi chú "Chỉ đổi trên máy bạn, trong ván này"; link "Đổi mẫu mặc định" → `/bo-suu-tap`;
   `board-view.tsx` truyền `game.id`. Sửa `room-display-picker.test.tsx`.
8. `pages/collection.tsx`: đoạn giải thích mẫu mặc định trong ván.

## Kiểm tra

9. `make gen` không lệch, `make test`, `cd frontend && pnpm -r typecheck && pnpm lint`.
10. Stack riêng, hai tài khoản test với mẫu khác nhau: tạo phòng/vào phòng, chụp ảnh hai phía +
    khán giả.
