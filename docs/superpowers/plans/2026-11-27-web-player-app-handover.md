# Bàn giao: app người chơi `frontend/apps/web`

> Cập nhật: 2026-11-27. Viết để người khác (hoặc phiên Claude khác) làm tiếp khi chủ dự án vắng.

## Vị trí làm việc
- Worktree: `.claude/worktrees/frontend-web-bea8cc`
- Nhánh: `feature/quandh/frontend_web` (tách từ `develop` @ 98753e3). Mới commit local, **chưa push**.
- Không push lên remote `openai`. Muốn push `origin` hoặc merge vào `develop` thì hỏi chủ dự án trước.

## Đã xong
1. Khảo sát backend/proto/frontend hiện có (kết quả nằm trong tài liệu thiết kế, mục 5 và 6.8).
2. Chủ dự án đã chốt: **bàn cờ làm cả 2D và 3D, có nút chuyển** (phương án C).
3. Danh sách trang MVP đã đề xuất; chủ dự án chưa phản đối (xem thiết kế, mục 2).
4. Reviewer (vai người triển khai) đã đọc thiết kế; các điểm backend trả lời được đã ghi vào thiết kế kèm `file:dòng`, câu hỏi còn lại ở mục 10 của thiết kế.
5. Bản nháp thiết kế: [`docs/superpowers/specs/2026-11-27-web-player-app-design.md`](../specs/2026-11-27-web-player-app-design.md) — **chờ chủ dự án duyệt**. Các quyết định "(mình chốt)" trong đó là của người viết, chưa được xác nhận.

## Chưa làm (theo thứ tự)
1. **Chủ dự án duyệt tài liệu thiết kế** (sửa nếu cần) và trả lời 3 câu hỏi ở mục 10 của thiết kế (plugin asset tạm; bàn 3D làm ngay hay chờ bộ quân mới; màn kết quả "có thì hiện"). Nếu chủ dự án cho phép làm tiếp mà không trả lời, dùng mặc định ghi trong thiết kế. Chưa có câu trả lời về việc xem bản phác giao diện trong trình duyệt — coi như bỏ qua, làm bằng chữ.
2. Lập kế hoạch triển khai bằng skill `superpowers:writing-plans`, lưu ở `docs/superpowers/plans/2026-11-27-web-player-app.md`, chia theo thứ tự ở thiết kế mục 7. Mốc giữa quan trọng: chơi được ván 2D giữa hai trình duyệt.
3. Triển khai bằng `superpowers:subagent-driven-development`: Sonnet viết code, Opus review, Haiku điều tra (quy tắc trong `~/.claude/CLAUDE.md` của chủ dự án).
4. Kiểm tra: `pnpm -r build`, `pnpm -r test` (trong `frontend/`), `make test`; chơi tay một ván trọn vẹn giữa hai trình duyệt trên `make dev` (lấy email xác minh ở Mailpit :8025).
5. Commit trên nhánh này; hỏi chủ dự án trước khi push/merge.

## Ràng buộc cần nhớ
- Không sửa `backend-go/**`, `proto/**`, `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `backend/`, `dist/`, `drizzle/`, `package.json` gốc, `.openai/`. Không port mã bàn/quân cũ trong `dist/`.
- Server là nguồn sự thật; client chỉ gợi ý nước hợp lệ và hiển thị đồng hồ đã bù lệch.
- UI tiếng Việt, code tiếng Anh, responsive, giữ tông cung đình tối của `packages/ui`.
- Hai route bắt buộc khớp link email của backend: `/xac-minh-email?token=` và `/dat-lai-mat-khau?token=`.
- Một phiên khác đang làm giai đoạn 3 ở backend (ghép trận, bảng xếp hạng, xem live, báo cáo, bảo trì) trên nhánh riêng. Code sinh trong `frontend/packages/api/src/gen` có thể xung đột khi merge → chạy lại `make gen-ts`.

## Việc cần backend (đã ghi trong thiết kế mục 9)
- Số liệu sau ván (Elo/điểm/XP) chỉ đến qua sự kiện realtime, không được lưu trên `Game` → tải lại trang là mất; đề xuất backend lưu lại.
- `CatalogItem` chưa trả manifest/đường dẫn asset, và chưa có gì phục vụ thư mục `assets/` qua HTTP. Tạm thời web tự phục vụ bằng plugin Vite đọc `catalog.json` (thiết kế mục 6.8); cần báo phiên giai đoạn 3 / chủ dự án.
