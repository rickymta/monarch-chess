# Chuẩn môi trường sảnh 3D và cảnh các khu (art bible + tech spec)

Ngày: 2026-11-27. Mở rộng từ `2026-11-27-character-model-standard.md` (nhân vật). Phạm vi: sảnh chính (`lobby/hall/*`), cảnh interior các khu (`lobby/scenes/*`), pipeline `frontend/tools/models` (T/), runtime `frontend/apps/web/src/lobby/env/` (E/).

Giữ nguyên: dữ liệu khu `LOBBY_ZONES` (`zones.ts`: id, tên, màu, icon, `shortTitle`, `page`, `center`, `size`, `prop`, `scene`, `npc`, `board`), điều hướng `?khu=`, top menu, panel khu (bàn phím, a11y), thông báo khi không có WebGL, logic đi lại/va chạm/chuyển cảnh. Thêm khu mới vẫn chỉ cần khai báo cấu hình: mọi phần dựng hình suy ra từ `center/size/prop/color/scene`.

## 1. Hiện trạng

- Sảnh 38×30 (HALL ±19/±15). Sàn là texture caro canvas, viền vàng bằng plane, 6 cột trụ hộp, lan can hộp, bệ khu là hộp phẳng màu khu, props khu bằng khối (`props.ts`: bàn, cổng, bục, màn hình, quầy, tủ). Tượng vua lấy từ catalog quân 3D.
- Interior: phòng 22×16, tường phẳng màu khu tối, bảng 10×5,6 có texture canvas, đèn điểm màu khu. Decor bằng khối, chỉ ở `high`.
- Ánh sáng: hemisphere + ambient + 1 directional (bóng 1024 khi high) + 2 point. Không IBL, không tone mapping.

## 2. Phong cách (art bible)

- **"Cung điện cờ vua Monarch"**: sảnh đá cẩm thạch tân cổ điển, sàn ô cờ lớn (cẩm thạch trắng xám / đá granite sẫm) viền vàng, cột cẩm thạch có chân và đầu cột mạ vàng, lan can con tiện, cổng vòm vào từng khu, cờ hiệu treo theo màu khu, đèn chùm và giá nến, cây cảnh trong chậu. Cùng họ stylized semi-realistic với nhân vật: hình khối rõ, PBR, chi tiết vừa đủ đọc được ở camera 6–20 m.
- Bảng màu nền: cẩm thạch `#d9d4cc`, granite `#2a2d30`, gỗ sẫm `#3b2a1e`, vữa tường kem `#cbbfa8`, vàng `#e0b44c` (metalness 1, roughness 0,3), nhung đỏ rượu `#6a2c3e`. Màu nhấn theo khu = `zone.color` (thảm nhung trên bệ, cờ hiệu, viền bảng, ánh sáng phụ interior).
- Ánh sáng: ấm, sáng vừa, tương phản mềm. IBL từ HDRI phòng khiêu vũ (Poly Haven `ballroom`, CC0) qua PMREM; một đèn hướng ấm làm key + bóng (high); nến/đèn là emissive (không thêm point light); tone mapping ACES, exposure ~1.

## 3. Nguồn và quy trình (đã chọn: (c) kết hợp)

| Loại | Nguồn | Giấy phép |
|---|---|---|
| Texture PBR 1k: `marble_01`, `granite_tile`, `herringbone_parquet`, `dark_wood`, `velour_velvet`, `beige_wall_001` | Poly Haven (API công khai) | CC0 |
| HDRI `ballroom` 1k | Poly Haven | CC0 |
| Props trang trí (đèn chùm, giá nến, cờ hiệu, ghế, bàn, ghế dài, kệ sách, tủ, ma-nơ-canh, quầy hàng, rương, bình, đèn tường) | Quaternius Fantasy Props MegaKit Standard | CC0 |
| Cây cảnh | Quaternius Stylized Nature MegaKit Standard | CC0 |
| Kiến trúc (cột, lan can, tường, cổng vòm, bệ, bục, khung bảng, khung biển tên, bàn cờ, cúp, gương) | dựng bằng script (lathe/extrude, UV theo mét, AO nướng vào màu đỉnh) | dự án |

`node src/fetch.ts` tải và kiểm SHA-256/MD5 mọi nguồn; `node src/env/index.ts` dựng file môi trường.

## 4. File & quy ước

`frontend/apps/web/public/models/env/`:
- `kit.glb` / `kit.lod1.glb`: các mảnh kiến trúc, mỗi mảnh một node gốc tên `Kit_<Name>`; chứa luôn **thư viện material** dùng cho hình học dựng lúc chạy (sàn, bệ theo kích thước khu): `M_Marble`, `M_Granite`, `M_Parquet`, `M_Wood`, `M_Velvet` (tô màu khu lúc chạy), `M_Plaster`, `M_Gold`, `M_Glass`, `M_Screen` (emissive).
- `props.glb` / `props.lod1.glb`: props Quaternius + cây, node `Prop_<Name>`, dùng chung 5–6 material trim-sheet.
- `hall.hdr` (1k, desktop). Mobile dùng `RoomEnvironment` của three (không tải).
- `manifest.json` (giống nhân vật). Ghi nguồn ở `public/models/CREDITS.md`.
- Đơn vị mét, Y lên, mặt trước +Z, gốc tại tâm chân đế (đặt thẳng lên sàn y = 0).

## 5. Budget

| Hạng mục | Desktop (`high`) | Mobile (`low`) |
|---|---|---|
| Tam giác hiển thị cả cảnh sảnh (kể cả nhân vật) | ≤ 450 000 | ≤ 180 000 |
| Draw call / khung (không tính bóng) | ≤ 200 | ≤ 130 |
| Bóng | directional 2048, frustum theo người chơi | tắt |
| Texture môi trường | ≤ 16 texture 1024² (WebP) | 512² |
| Dung lượng tải môi trường | ≤ 6 MB | ≤ 2,5 MB |
| FPS mục tiêu | 60 (1440×900, DPR 1) | ≥ 30 (390×844 DPR 3, CPU ×4) |
| `kit.glb` / `props.glb` | ≤ 120k / ≤ 80k tam giác, ≤ 3 MB mỗi file | lod1 ≤ 45k / 35k, ≤ 1,2 MB |

Kỹ thuật giữ budget: InstancedMesh cho mọi mảnh lặp (ô sàn, cột, con tiện, ghế, cây, nến); gộp hình học tĩnh theo material; cắt tường gần camera (cutaway); decor phụ chỉ ở `high`; LOD1 (texture 512 + simplify) ở `low`; frustum culling theo nhóm (bounding sphere từng cụm khu); không có point light động mới.

## 6. Sảnh chính

- **Sàn**: ô cờ 2×2 m cẩm thạch/granite (2 InstancedMesh), viền vàng gờ nổi quanh sàn và vòng tròn quanh tượng, sàn bóng nhẹ (roughness ~0,25, phản xạ IBL).
- **Tường bao**: module 4 m: chân tường gỗ sẫm ốp panel 1,2 m, vữa kem, gờ mái mạ vàng, cao 6 m, xen trụ áp tường. Cạnh nào đang ở phía camera thì ẩn tường cao, chỉ còn lan can con tiện cao 1 m (cutaway), để camera quay tự do không bị che.
- **Cột**: 6 cột cẩm thạch (vị trí `COLUMN_SPOTS`, giữ vật cản) có chân/đầu cột vàng.
- **Tượng**: giữ tượng vua catalog, bệ tiện cẩm thạch + vàng.
- **Khu**: mỗi khu một **bệ đá bậc** theo `size` (cao `PAD_HEIGHT`, viền cẩm thạch vát, thảm nhung màu khu ở giữa), **cổng vòm** tại `doorSpot` (cột vòm hai bên là vật cản, lối đi 2,4 m) với **biển tên nổi** (khung vàng, chữ canvas, màu khu) trên đỉnh vòm, cờ hiệu màu khu hai bên. Props theo `prop`:
  - `portals` (Ghép trận): 3 cổng vòm phát sáng màn sương teal/vàng.
  - `tables` (Phòng game): 3 bàn cờ gỗ có mặt bàn ô cờ + ghế, đèn nến.
  - `podium` (Bảng xếp hạng, mở): bục 3 bậc cẩm thạch/vàng (giữ `PODIUM_STEPS`), cúp vàng, bảng xếp hạng khung vàng, figure người chơi trên bục.
  - `screens` (Khán đài): màn hình lớn khung vàng + 2 dãy ghế dài bậc.
  - `kiosk` (Cửa hàng): quầy hàng có mái vải, bục trưng bày, rương/đồng xu/bình.
  - `wardrobe` (Phòng thay đồ): 2 tủ gỗ, gương khung vàng, ma-nơ-canh.
- **Trang trí chung**: đèn chùm treo cao (không chắn camera: chỉ ở `high`, đặt ngoài vùng camera thường nhìn hoặc cao > 7 m), giá nến đứng cạnh cột, cây cảnh chậu ở góc, ghế dài dọc tường, thảm nhung đỏ nối từ tượng tới từng cổng khu.
- Vật cản mới (cổng vòm, giá nến, cây) được thêm vào danh sách obstacle như hiện tại.

## 7. Cảnh interior các khu

- Giữ hình phòng 22×16, camera và `BOARD` (10×5,6) để layout panel và test giữ nguyên.
- Tường dùng module tường của sảnh (gỗ + vữa + gờ vàng) với dải màu khu; sàn theo khu (cẩm thạch ô cờ cho Ghép trận, parquet cho Phòng game/Thay đồ, thảm nhung cho Khán đài/Cửa hàng).
- **Bảng điện tử**: khung kit `Kit_ScreenFrame` (viền vàng, đèn hắt màu khu), mặt bảng là texture canvas hiện có (emissive).
- Decor theo `prop` dùng cùng props với sảnh; mỗi phòng ≤ 60 mesh (dùng instancing/gộp).
- NPC đứng trước bảng (đã có), ánh sáng: IBL + key light + một đèn màu khu (giữ).

## 8. Runtime (E/)

- `env-assets.ts`: nạp `kit.glb`, `props.glb` (+lod1 ở low), HDRI (PMREM), cache theo URL, lấy material theo tên, tạo InstancedMesh từ node `Kit_*`/`Prop_*`.
- `hall-env.ts`: `buildHallEnvironment(scene, zones, quality)` → { obstacles, update(camera) (cutaway), dispose }.
- `zone-dressing.ts`: dựng bệ, cổng, biển tên, props theo `prop` cho một khu (dùng cho cả sảnh và interior).
- `interior-env.ts`: dựng phòng interior theo khu.
- Dự phòng: nếu file môi trường lỗi tải, giữ hình học cũ (procedural) để sảnh không trống.

## 9. Kiểm tra

- Validator mở rộng cho `env/*.glb` (budget, tên node `Kit_`/`Prop_`, material trong danh sách, texture WebP lũy thừa 2).
- Test hiện có về khu/cửa/bục/interior phải giữ xanh; thêm test cho cutaway, obstacle cổng vòm, dựng khu từ cấu hình bất kỳ.
- Đo: draw call/tam giác/FPS/thời gian tải trước–sau bằng `T/src/perf/perf.ts`; ảnh trước/sau desktop + mobile cho sảnh và từng khu.
