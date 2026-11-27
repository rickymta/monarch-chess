# Cửa hàng 3D: phòng trưng bày và ảnh thu nhỏ render phía client

Ngày: 2026-11-27. Phạm vi: `frontend/apps/web` (gọi tắt W/). Không đổi backend, không sửa `assets/**`, `backend-go/db/assetseed/**`.

## 1. Kiểm tra dữ liệu (catalog.json, 98 mục)

| kind | số mục | format | mặc định | giá | miễn phí | file asset | thiếu | hỏng | ảnh xem trước có sẵn |
|---|---|---|---|---|---|---|---|---|---|
| pieces3d | 36 | glb | classic | 0–40 | 5 | 36 model.glb | 0 | 0 | **không có** (chỉ GLB) |
| pieces2d | 32 | webp | ink-classic | 0–40 | 5 | 384 webp (32×12) | 0 | 0 | có: `wk`, `bq` của từng bộ |
| boards | 30 | json | royal | 0–40 | 5 | 30 theme.json | 0 | 0 | không (chỉ 4 màu) |

- id duy nhất, `sort_order` 0..97 liền, mỗi kind đúng một mục mặc định, mọi version = 1.
- Proto `CatalogItem` và manifest không có trường ảnh/thumbnail; `assets/` không có png/jpg/svg.
- Bất thường (để chủ dự án quyết định, không sửa): cùng tên khác giá giữa 3D/2D — "Cơ khí" (`clockwork` 40 / `ink-clockwork` 20), "Đèn lồng" (`batten` 20 / `ink-lantern` 0). 7 tên trùng giữa 3D và 2D (cặp chủ đề, có chủ ý). `assets/README.md` ghi 10 bộ 2D nhưng catalog có 32.

## 2. Ảnh thu nhỏ render phía client

- Quân 3D: render từ chính GLB (vua trắng + hậu đen, giống thẻ 2D) trên **một** `WebGLRenderer` dùng chung, canvas không gắn DOM, xếp hàng render tuần tự, xuất `image/webp` (fallback png) → object URL.
- Bàn: render bàn 3D thu nhỏ (8×8, viền, nẹp theo `theme.json`) nhìn chéo. Không WebGL → swatch 2×2 như cũ.
- Quân 2D: giữ ảnh `wk`/`bq` có sẵn.
- Cache: bộ nhớ (Map key → object URL) + IndexedDB `monarch-thumbs` (key `v{STYLE}:{id}:{version}:{px}` → Blob). Đổi kiểu render = tăng `THUMB_STYLE` (hiện là 3); khi mở DB, key của style cũ bị xoá. Không có IndexedDB → chỉ bộ nhớ. Mất WebGL context → không lưu ảnh, bỏ renderer.
- GLB tải song song; chỉ phần dựng, render, mã hoá là tuần tự trên renderer chung.
- Lười: chỉ render khi thẻ vào khung nhìn (IntersectionObserver, `rootMargin` 200px). Module renderer là `import()` động, nên three.js vẫn ở chunk lazy. Renderer tự giải phóng context sau 20 s rảnh.
- GLB cho thumbnail tải riêng (không vào `sceneCache` của bàn cờ), dispose sau khi render để không giữ 36 mô hình trong bộ nhớ.
- Lỗi/không WebGL → biểu tượng vương miện (quân 3D) hoặc swatch (bàn).

## 3. Bố cục cửa hàng

Desktop (≥1024px): tiêu đề "Cửa hàng · Phòng trưng bày" + chip điểm; tab loại có số lượng; bộ lọc Tất cả / Chưa có / Đã có (ẩn với khách). Hai cột: trái là **sân khấu** dính (sticky) chiếm ~3/5, phải là lưới thẻ.

Sân khấu: nền gradient xanh đêm như sảnh 3D, tên + loại + giá + nút hành động của món đang xem.
- Quân 3D: hai chế độ "Trưng bày" (bệ tròn, 6 quân trắng hàng trước + 6 quân đen hàng sau, tự xoay chậm, tắt khi `prefers-reduced-motion`) và "Trên bàn" (bàn bắt đầu với bộ đang dùng + món này).
- Quân 2D, bàn: "Trên bàn" (2D/3D theo nút chuyển).
- Thanh công cụ nổi góc phải: Phóng to / Thu nhỏ, "Tự xoay" (aria-pressed, chỉ ở trưng bày); 2D/3D dưới bàn. Chọn kiểu xem là hai nút aria-pressed trong `role=group`.
- Header sân khấu chỉ hiện trạng thái (Đang dùng/Đã có/Phần thưởng/Mặc định); giá nằm ở hàng hành động.
- Chiều cao khung trưng bày theo màn hình (`100dvh - 19rem`) để sân khấu dính vừa màn hình.

Mobile (<1024px): chỉ lưới thẻ; bấm thẻ hoặc "Xem trước" mở sân khấu trong hộp thoại (WebGL chỉ sống khi mở).

Thẻ: nút chọn (thumbnail + tên + nhãn Đang dùng/Đã có/Mặc định/Phần thưởng), chân thẻ là giá + hành động. Không lồng nút trong nút. Hành động giữ đúng chữ cũ: Mua, Nhận, Miễn phí, Dùng, Đang dùng, Đã có, Không đủ điểm, Chỉ nhận qua phần thưởng, Mặc định (khách).

Lăn chuột: `WheelGuard` bắt sự kiện `wheel` ở pha capture trên khung 3D; không giữ Ctrl/⌘ thì `stopPropagation` (OrbitControls không nhận, trang cuộn bình thường) và hiện gợi ý "Giữ Ctrl (⌘) và lăn để phóng to" 1,5 s. Nút zoom gửi `WheelEvent` có `ctrlKey` vào canvas, dùng được cho mọi khung OrbitControls mà không sửa `board/three/*`. OrbitControls 0.187 nhân delta ×10 khi có Ctrl (coi là pinch), nên guard đổi mỗi nấc Ctrl+lăn chuột (|deltaY| ≥ 50 hoặc deltaMode dòng) thành một bước nhỏ (`ZOOM_STEP` 12); nút zoom dùng `BUTTON_STEP` 30 (~1/7 dải zoom). Chạm: pinch/kéo như cũ.

Bộ sưu tập: dùng cùng thumbnail. Desktop: xem trước dính bên trái. Mobile: xem trước là nút mở/đóng thu gọn ở đầu trang (mặc định đóng, chỉ mount bàn khi mở). Có `WheelGuard`.

## 4. Không đụng

`src/game/*`, `src/lobby/*`, `components/layout.tsx`, `board/three/*`. `catalog/loadout-preview.tsx` chỉ thêm prop kích thước.

## 5. Cần chủ dự án

- Có muốn ảnh thumbnail tĩnh trong `assets/` (vd. `assets/pieces3d/<id>/v1/thumb.webp`, `assets/boards/<id>/v1/thumb.webp`) và trường `manifest.thumbnail` trong seed không? Nếu có, client dùng ảnh đó trước, render chỉ là dự phòng.
- Giá lệch giữa cặp 3D/2D cùng tên (xem mục 1) có chủ ý không.
