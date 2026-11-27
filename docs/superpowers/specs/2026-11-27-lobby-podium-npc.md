# Sảnh 3D: bục vinh danh top 3 và NPC theo khu

Ngày: 2026-11-27 · Branch `feature/quandh/lobby_podium_npc` (từ develop `7aff75c`).
Tiếp nối spec `2026-11-27-lobby-3d.md`.

## Mục tiêu

1. Khu Bảng xếp hạng có bục vinh danh. Ba người đứng đầu đứng trên bục: hạng 1 ở giữa và cao nhất, hạng 2 bên trái, hạng 3 bên phải (trái/phải tính theo người nhìn từ giữa sảnh). Mỗi figure dùng đúng ngoại hình người đó đã chọn trong Phòng thay đồ. Trên đầu có biển tên (HTML) ghi hạng, tên và Elo hoặc rank mùa. Bấm figure hay biển tên thì mở `/nguoi-choi/$id`.
2. Ngoại hình nhân vật được lưu trên server, để người khác thấy được.
3. Các khu còn lại có một NPC đứng gác. NPC có hoạt ảnh idle, quay đầu nhìn người chơi và vẫy tay khi người chơi bước vào khu. Bong bóng lời chào hiện vài giây.

## Lưu ngoại hình

### Dữ liệu

Migration `00010_avatar_appearance.sql` thêm cột `users.avatar_appearance jsonb NULL`, có `CHECK (jsonb_typeof(avatar_appearance) = 'object')`. Giá trị `NULL` nghĩa là người chơi chưa chọn, và client dùng ngoại hình mặc định.

Session tách phiên và session phòng game cũng có thể thêm migration. Nếu trùng số `00010`, phiên điều phối đổi số; file này không phụ thuộc migration nào sau `00009`.

JSON lưu trong cột: `{"body":"nam","outfit":"thuong-phuc","top":"#3d7a6c","bottom":"#2b3440","hair":"#1c1714","skin":"#e3b48d"}`

Ràng buộc validate (proto dùng `buf.validate`, Go validate lại khi ghi):

| Trường | Giá trị hợp lệ |
|---|---|
| `body` | `nam`, `nu` |
| `outfit` | `thuong-phuc`, `the-thao`, `le-phuc`, `hoang-gia` |
| 4 màu | `^#[0-9a-f]{6}$` (chữ thường). Không ép theo bảng màu của client, để client mở rộng bảng màu mà không phải đổi server |

Khi đọc mà JSON hỏng hoặc có giá trị lạ (ví dụ outfit đã bị gỡ), server coi như chưa chọn và không trả trường này.

### API (proto `monarch.v1`)

- `common.proto`: thêm `message AvatarAppearance { body, outfit, top_color, bottom_color, hair_color, skin_color }`.
- `AccountService.SetAppearance(SetAppearanceRequest{appearance}) → SetAppearanceResponse{me}`. Trường `appearance` bắt buộc. Tài khoản đã xoá mềm không ghi được.
- `Me.appearance = 13`, `PublicProfile.appearance = 7`, `LeaderboardEntry.appearance = 8`. Trường không có giá trị khi người chơi chưa chọn.
- Ngoại hình chỉ gắn vào entry bảng xếp hạng, không gắn vào `UserSummary`. `UserSummary` có mặt ở mọi nơi, gắn vào đó sẽ phải sửa mọi query.
- Bảng xếp hạng vẫn cache Redis 60 giây. Đổi ngoại hình sẽ hiện trên bục sau tối đa 60 giây. Không xoá cache mỗi lần đổi màu, vì Phòng thay đồ lưu ngay sau từng cú bấm.

### Client

- `lobby/avatar.ts`: thêm `lookFromProto` / `lookToProto`, chuyển đổi thuần.
- `useAvatarLook`:
  - Server là nguồn chính. localStorage chỉ là bản đệm để vẽ ngay.
  - Mỗi thay đổi được ghi vào bộ nhớ đệm (giao diện đổi tức thì), rồi gọi `SetAppearance`. Khi xong, cập nhật cache `me`.
  - Khi còn lệnh ghi đang chờ thì không chép giá trị từ server đè lên.
  - Lần đầu: nếu `me.appearance` trống mà localStorage có ngoại hình cũ, đẩy giá trị đó lên server (mỗi phiên tải trang một lần cho mỗi user).

## Bục top 3

- **Lấy bảng nào: theo tab đang chọn trong bảng điều khiển khu Bảng xếp hạng.** Mặc định là Elo Blitz, cùng mặc định với panel.
  - Lựa chọn tab nằm trong store nhỏ `hall/podium-board.ts` (bộ nhớ trang, không lưu lâu dài). Panel đọc và ghi store này thay cho `useState`.
  - Bục gọi đúng request của panel (`page 1, size 10`), nên React Query dùng chung cache và không phát sinh thêm request.
  - Lý do: Elo Blitz là thể thức đông người nhất. Cho bục đổi theo tab giúp người chơi xem được top của thể thức mình quan tâm mà không cần thêm điều khiển mới.
- Logic thuần trong `hall/podium.ts`:
  - `pickPodium(entries, kind)` lấy tối đa 3 entry hạng 1–3, bỏ entry không có `user.id` hoặc có `user.deleted`, rồi chuyển ngoại hình bằng `lookFromProto`, thiếu thì dùng `DEFAULT_LOOK`.
  - Nhãn điểm: Elo thì là "1850 Elo"; rank mùa thì là "Vàng II · 45 điểm".
  - `podiumSpots(zone)` tính vị trí đứng trên ba bậc của prop `podium`. Hằng số bậc được dùng chung với `props.ts`.
- Figure là `createCharacter(look)` đứng yên, chạy idle. Hạng 1 thỉnh thoảng giơ tay ăn mừng. Khu nào có `prop: "podium"` thì bục đặt ở khu đó.
- Bấm figure (raycast trước khi raycast sàn) hoặc biển tên (`<Link>`, dùng được bằng bàn phím) thì mở hồ sơ công khai. Tài khoản đã xoá thì backend đã lọc khỏi danh sách.

## NPC

- `zones.ts` **thêm** trường tuỳ chọn `npc?: ZoneNpc { role, name, greeting, spot }`. `spot` là toạ độ (x, z) trong khung toạ độ của pad (cùng khung với prop, lưng quay về −z).
- `hall/npc.ts` có `Record<NpcRole, …>`, nên thêm vai mới mà quên dựng sẽ không qua typecheck.
- `zones.test.ts` kiểm tra mỗi NPC đứng trong pad, cách tâm pad ít nhất 1.6 (chừa chỗ mở bảng) và không đè lên vật cản của prop.

| Khu | Vai | Phụ kiện đặc trưng |
|---|---|---|
| Ghép trận | Tiếp tân (nữ) | tai nghe có mic, máy tính bảng |
| Phòng game | Trọng tài (nam) | áo sọc đen trắng, còi đeo cổ, mũ lưỡi trai |
| Khán đài | Bình luận viên (nam) | headphone, micro cầm tay |
| Cửa hàng | Người bán hàng (nữ) | tạp dề, nơ, hộp quà |
| Phòng thay đồ | Thợ may (nam) | thước dây quàng cổ, gối cắm kim ở cổ tay, kính |
| Bảng xếp hạng | (không có NPC) | bục top 3 đã đứng ở đây |

**Cách dựng: hình khối procedural**, dùng chung `createCharacter` với người chơi, rồi gắn thêm phụ kiện lên `head`/`armL`/`armR`/`upper`. Không dùng .glb vì:
- Khớp phong cách 100% với nhân vật và figure trên bục.
- Không phải tải thêm byte nào.
- Không phải lo giấy phép. Có tham khảo Kenney (Mini/Blocky Characters, CC0), Quaternius (Universal Animation Library, CC0) và Poly Pizza, nhưng nhiều mục trên Poly Pizza là CC-BY và phải kiểm từng mục.
- Mô hình rig xương sẽ khác hẳn phong cách khối hiện có.

Phụ kiện lấy ý tưởng từ cách làm NPC low-poly phổ biến: mỗi vai cần 2–3 chi tiết tạo hình bóng riêng, nhìn xa vẫn nhận ra.

Hoạt ảnh, tính hoàn toàn bằng code:
- Thở: dùng sẵn idle của `character.update`.
- Lệch pha theo từng NPC, để các NPC không thở cùng nhịp.
- Quay đầu nhìn người chơi khi cách dưới 5 đơn vị. Góc quay giới hạn ±65°, làm mượt.
- Vẫy tay phải khoảng 2.2 giây khi người chơi bước vào khu, và thỉnh thoảng khi người chơi đứng gần.
- `character.update(dt, speed, pose?)` nhận thêm `pose { headYaw, wave, cheer }`. Không truyền `pose` thì hành vi y như cũ.

Bong bóng lời chào là phần tử HTML chiếu lên trên đầu NPC. Nó hiện khoảng 5 giây khi người chơi bước vào khu, và có `aria-hidden`, vì vùng `aria-live` đã báo tên khu.

## Cảnh riêng theo khu (bổ sung 2026-11-27)

Yêu cầu của chủ dự án:

> "Khi người chơi vào các khu vực thì tiến hành chuyển cảnh, tạo giao diện 3d riêng cho các khu vực để các NPC giao tiếp riêng với người chơi với bảng điện tử sau lưng NPC, riêng khu vực bảng xếp hạng thì để không gian mở"

### Cấu hình

`zones.ts` chỉ **thêm**:

- `scene: "interior" | "open"`. Bảng xếp hạng là `open`, các khu còn lại là `interior`.
- `npc.lines?: { ask, reply }[]`: các câu hỏi nhanh trong hộp thoại.
- `board?: { headline }`: dòng chữ chạy trên bảng điện tử.

Kiểm tra trong `zones.test.ts`: khu `interior` phải có `npc`.

### Cảnh

- Mã cảnh nằm ở `lobby/scenes/`. Mỗi cảnh là một `THREE.Scene` riêng, vẽ bằng chung renderer và WebGL context của sảnh (không tạo context thứ hai).
- Cảnh được dựng khi vào khu và giải phóng toàn bộ geometry/material/texture khi rời khu.
- Bố cục một phòng: sàn và tường mang màu khu. NPC đứng giữa, quay mặt về camera. Sau lưng NPC là bảng điện tử lớn: khung tối, mặt phát sáng dùng canvas texture, có tiêu đề khu và `board.headline`. Nhân vật người chơi đứng ở tiền cảnh, quay lưng về camera.
- Camera cố định, đong đưa rất nhẹ. NPC quay đầu nhìn người chơi và vẫy tay chào khi cảnh mở.

### Bảng điều khiển trên bảng điện tử

Panel HTML hiện có (`ZONE_PANELS`) được **phủ lên đúng hình chữ nhật của màn hình**:

- Hình chữ nhật này được chiếu từ 4 góc màn hình 3D sang toạ độ CSS và tính lại khi đổi kích thước.
- Panel vẫn là DOM thật, nên dùng được bằng bàn phím và trình đọc màn hình. Không dùng CSS3DRenderer, vì nó làm chữ mờ khi biến đổi phối cảnh và khó dùng với focus.
- Trên mobile (< 768px) màn hình quá nhỏ, nên panel dùng bottom sheet như hiện tại. Bảng điện tử 3D lúc đó chỉ hiển thị phần trang trí.

### Hộp thoại NPC

Hộp thoại là khối DOM đặt cạnh NPC, gồm:

- tên NPC;
- lời chào;
- các nút lựa chọn: các câu `lines` (bấm vào thì NPC trả lời bằng `reply`), "Mở bảng" (đưa focus vào panel) và "Quay lại sảnh".

Hộp thoại có `role="dialog"` không modal, dùng được bằng phím Tab.

### Chuyển cảnh

- **Vào khu:**
  1. Khi người chơi bước lên pad của một khu `interior`, hoặc bấm menu hay nhãn để đi tới khu đó, camera sảnh tiến lại gần pad trong khoảng 0.5 giây và màn hình mờ dần sang đen.
  2. Đổi sang cảnh của khu.
  3. Màn hình hiện dần lại, camera lùi nhẹ từ gần ra vị trí cố định.
- **Ra khu:**
  - Bấm Esc hoặc nút "Quay lại sảnh" để ra.
  - Chuyển cảnh chạy ngược lại.
  - Nhân vật xuất hiện ở "cửa" khu: ngay ngoài mép pad, phía gần tâm sảnh, quay mặt ra sảnh. Như vậy không bị vào lại khu ngay lập tức. Muốn vào lại thì phải bước lên pad lần nữa.
- **`prefers-reduced-motion`:** chỉ mờ nhanh 150 ms, camera không bay.
- **Khu `open` (Bảng xếp hạng):** không đổi cảnh. Camera tiến gần hơn (giảm khoảng cách tới vật đang nhìn) để nhìn rõ bục, và panel mở dạng drawer như cũ.

### Liên quan session top menu

Session đó dùng `?khu=<id>` để mở khu.

- Vào cảnh hay ra cảnh vẫn gọi `onZoneChange`. Ra cảnh thì `onZoneChange(null)`, nên URL vẫn đồng bộ như thiết kế của session đó.
- Khi gỡ xung đột ở `lobby-hall.tsx`, phiên điều phối giữ cả hai: `?khu` quyết định khu nào, cảnh quyết định cách hiển thị.

## Hiệu năng

- Gộp mesh theo vật liệu trong từng khớp của nhân vật (`mergeGeometries`). Mỗi nhân vật giảm từ khoảng 30 draw call xuống khoảng 15. Người chơi cũng được hưởng.
- Chất lượng `low` (mobile hoặc máy ≤ 4 nhân): bỏ bóng (như hiện có). Hoạt ảnh NPC và figure ở xa (> 16 đơn vị tính từ người chơi) chỉ cập nhật khi khung hình được vẽ.
- Vẫn giữ chế độ vẽ ít khung hình khi đứng yên (`IDLE_FRAME_MS`). NPC chỉ được cập nhật trong các khung hình mà vòng lặp đã quyết định vẽ.
- three.js vẫn nằm trong chunk tải lười.

## File dùng chung bị sửa (để phiên điều phối gỡ xung đột)

- `lobby/zones.ts`: chỉ thêm `NpcRole`/`ZoneNpc`, trường `npc?`, `scene`, `board?` và giá trị cho từng khu.
- `lobby/zones.test.ts`: thêm test cho NPC và cảnh.
- `lobby/zone-panel-frame.tsx`: thêm prop tuỳ chọn `panelStyle`.
- `lobby/panels/leaderboard-panel.tsx`: thay 2 `useState` bằng `usePodiumBoard()`.
- `lobby/panels/wardrobe-panel.tsx`: dùng phần tử thứ ba `isError` để hiện toast lỗi.
- `lobby/avatar.ts`: đồng bộ server (bộ ghi theo user, mỗi lúc một yêu cầu) và hàm chuyển đổi proto.
- `lobby/hall/lobby-hall.tsx` (+ test):
  - nối `HallExtras` và `usePodiumFigures`;
  - thêm state `interior` và `<ZoneInterior>`;
  - drawer chỉ dùng cho khu `open`.
- `lobby/hall/world.ts`, `props.ts`, `character.ts`, `hall.css`.
- `pages/lobby.test.tsx`: mock thêm `setAppearance`.
- Backend:
  - `proto/monarch/v1/{common,account,leaderboard}.proto`;
  - `internal/account`, `internal/leaderboard`, `internal/ratelimit/interceptor.go`;
  - `db/queries/{users,leaderboard}.sql`;
  - migration `00010_avatar_appearance.sql`. Nếu trùng số với `00010_session_scope.sql` của nhánh tách phiên thì đổi tên thành `00011`.

## Kiểm thử

- Go:
  - Validate ngoại hình (bảng test).
  - `SetAppearance` rồi `GetMe` trả về đúng.
  - `GetPublicProfile` có ngoại hình.
  - Entry bảng xếp hạng (Elo và mùa) có ngoại hình.
  - Tài khoản xoá mềm không ghi được.
  - JSON hỏng trong DB thì không trả trường.
- Web:
  - `lookFromProto`/`lookToProto`.
  - `pickPodium` (thứ tự, bỏ tài khoản đã xoá, mặc định, nhãn điểm).
  - `podiumSpots` (hạng 1 cao nhất, hạng 2 bên trái người nhìn).
  - Cấu hình NPC trong `zones.test.ts`.
  - `useAvatarLook` đẩy localStorage lên lần đầu.
  - `character.update` với `pose`.
