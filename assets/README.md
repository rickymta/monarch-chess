# Catalog Monarch

Mỗi mẫu có ID ổn định và thư mục phiên bản riêng. Giá tính bằng điểm. Ba nhóm được chọn độc lập. Mọi đường dẫn trong manifest tính từ gốc kho source.

| Nhóm | Asset v1 | Quy ước |
|---|---|---|
| pieces3d | model.glb | Một scene gồm 12 node gốc. Manifest ánh xạ mã quân sang tên node. |
| pieces2d | 12 ảnh WebP trong suốt | Manifest ánh xạ mã quân sang ảnh. Schema cũng chấp nhận bộ PNG. |
| boards | theme.json | Bốn màu RGB dạng #rrggbb cho light, dark, frame và trim. |

Mã quân gồm màu w/b và loại p/n/b/r/q/k. Máy khách chọn màu theo ván. Để tái tạo GLB, chạy `node scripts/generate-piece-glbs.mjs` ở gốc repo.

Để tái tạo 10 bộ ảnh 2D của Royal Collection, chạy `python3 scripts/generate-royal-portraits.py` với Pillow hỗ trợ WebP. Chạy `node scripts/check-asset-catalog.mjs` để đối chiếu manifest seed với các tệp trong kho.

Chạy `make seed` để migrate và nạp catalog vào PostgreSQL dev qua Docker Compose. Khi dùng DATABASE_URL riêng, chạy `go run ./cmd/migrate up` rồi `go run ./cmd/migrate seed` trong backend-go.

Dữ liệu khởi tạo nằm ở backend-go/db/assetseed/catalog.json. catalog_items chứa thông tin cửa hàng, asset_versions chứa định dạng và manifest theo cặp ID/phiên bản. Seed chạy trong một transaction và giữ dữ liệu đã tồn tại. Để thay nội dung mẫu đã phát hành, thêm thư mục và bản ghi phiên bản mới. Các tệp media được giữ ngoài PostgreSQL.
