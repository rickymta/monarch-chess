# Bàn giao: app người chơi `frontend/apps/web`

> Cập nhật: 2026-11-27 — **tạm dừng sau Task 3**. Viết để người khác (hoặc phiên Claude khác) làm tiếp.

## Vị trí làm việc
- Worktree: `.claude/worktrees/frontend-web-bea8cc`
- Nhánh: `feature/quandh/frontend_web` (tách từ `develop` @ 98753e3). Mới commit local, **chưa push**.
- Không push lên remote `openai`. Muốn push `origin` hoặc merge vào `develop` thì hỏi chủ dự án trước.

## Đã xong
1. Khảo sát backend/proto/frontend hiện có (kết quả nằm trong tài liệu thiết kế, mục 5 và 6.8).
2. Chủ dự án đã chốt: **bàn cờ làm cả 2D và 3D, có nút chuyển** (phương án C).
3. Danh sách trang MVP đã đề xuất; chủ dự án chưa phản đối (xem thiết kế, mục 2).
4. Reviewer (vai người triển khai) đã đọc thiết kế; các điểm backend trả lời được đã ghi vào thiết kế kèm `file:dòng`, câu hỏi còn lại ở mục 10 của thiết kế.
5. Thiết kế: [`docs/superpowers/specs/2026-11-27-web-player-app-design.md`](../specs/2026-11-27-web-player-app-design.md) — **chủ dự án đã duyệt** cùng các mặc định ở §10 (plugin asset tạm; làm 3D ngay sau mốc 2D; màn kết quả "có thì hiện").
6. Kế hoạch triển khai: [`2026-11-27-web-player-app.md`](2026-11-27-web-player-app.md) — 11 task.
7. **Task 1 (khung app, trạng thái đăng nhập, layout) — xong, đã review** (commit `919af6f`, sửa `4df14ab`). Guard đăng nhập nằm ở `beforeLoad` của route `authed` (`src/lib/auth.tsx` `requireAuth`), router có context `{queryClient, transport}` và đã đăng ký kiểu (`Register`).
8. **Task 2 (đăng ký, đăng nhập, xác minh email, quên/đặt lại mật khẩu, dải nhắc xác minh, đăng xuất) — xong, đã review** (commit `47e70d7`, `8dcc4e9`). `renderApp(path, transport, { strict })` trong `src/test/render.tsx` dùng cho test.
9. **Task 3 (plugin asset catalog) — xong, đã review** (commit `7b21063`). `frontend/apps/web/vite-plugin-catalog-assets.ts` đọc `backend-go/db/assetseed/catalog.json` + `assets/` (chỉ đọc), phục vụ `/catalog-assets/…` khi dev và copy vào `dist/catalog-assets/` khi build (98 mục, 450 tệp, ~14 MB); lớp `src/catalog/assets.ts` (`useCatalogManifest`, `pieceImageUrl`, `pieceModel`, `useBoardTheme`). Reviewer đã chạy thử dev server: đúng content type, mọi kiểu vượt thư mục đều 404.
10. Kiểm tra sau Task 2: `pnpm -r test` (web 17, admin 1, api 3) và `pnpm -r build` trong `frontend/` đều qua. Chưa chạy `make test`, chưa thử trên stack dev.

## Chưa làm (theo thứ tự)
1. Làm tiếp từ **Task 4** (kết nối realtime, bù lệch đồng hồ, cập nhật cache ván) tới Task 11, theo thứ tự, bằng `superpowers:subagent-driven-development`: Sonnet viết code, Opus review, Haiku điều tra (quy tắc trong `~/.claude/CLAUDE.md` của chủ dự án).
2. Kiểm tra: `pnpm -r build`, `pnpm -r test` (trong `frontend/`), `make test`; chơi tay một ván trọn vẹn giữa hai trình duyệt trên `make dev` (lấy email xác minh ở Mailpit :8025).
3. Commit trên nhánh này; hỏi chủ dự án trước khi push/merge.

## Cách làm tiếp quy trình
- Sổ theo dõi (ledger) của quy trình nằm ở `.superpowers/sdd/2026-11-27-web-player-app/progress.md` trong worktree (git bỏ qua, **không được commit**; mất nếu chạy `git clean -fdx`). Trong đó có bảng rà soát trước khi chạy, ruling và các task đã xong. Nếu ledger mất, dựa vào `git log` và tài liệu này.
- Ruling: kind trong seed là `boards` (số nhiều); `ManifestEntry.kind` dùng `board`.
- Ruling đã chốt: `useBoardController` nhận thêm `lastUci?: string` (Task 5 — văn bản kế hoạch có dùng nhưng chữ ký thiếu).

## Ghi chú nhỏ để xử lý sau (review ghi lại, chưa sửa — đưa vào review cuối nhánh)
- Menu avatar chưa đóng khi bấm ra ngoài/Escape; `Dialog` chưa bẫy focus.
- `setTimeout` của toast chưa huỷ khi unmount.
- Thanh điều hướng chính ẩn dưới 768 px, chỉ còn "Thanh tab" trong cây truy cập.
- Guard chỉ chạy khi vào route; phiên hết hạn giữa chừng chưa tự chuyển về đăng nhập cho tới khi `useMe` tải lại.
- `validateSearch` gõ kiểu `Record<string,string|undefined>` làm lỏng kiểu search (`router.tsx`); prop `transport` thừa trong `App`.
- Quên mật khẩu: lỗi mạng/`Unavailable` vẫn hiện câu "nếu email tồn tại…".
- `safeNext` nên từ chối dấu `\` (vd. `/\evil.com`), reviewer đánh giá không khai thác được.
- Plugin asset import `buildManifest` từ `assets.ts` nên kéo react-query vào cấu hình Vite → tách sang `src/catalog/manifest.ts`; import không đuôi gây cảnh báo `configLoader` của Vite 8 mỗi lần chạy; build chưa kiểm tra đường dẫn là thư mục; kind lạ trong seed bị coi là bàn; thiếu catalog.json khi dev trả 500 trần; middleware chưa có test HTTP tự động.
- Test: shim `userEvent` thực chất là `fireEvent`; thiếu test cho mật khẩu nhập lại không khớp, thiếu token, lỗi xác minh, toast gửi lại.

## Ràng buộc cần nhớ
- Không sửa `backend-go/**`, `proto/**`, `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `backend/`, `dist/`, `drizzle/`, `package.json` gốc, `.openai/`. Không port mã bàn/quân cũ trong `dist/`.
- Server là nguồn sự thật; client chỉ gợi ý nước hợp lệ và hiển thị đồng hồ đã bù lệch.
- UI tiếng Việt, code tiếng Anh, responsive, giữ tông cung đình tối của `packages/ui`.
- Hai route bắt buộc khớp link email của backend: `/xac-minh-email?token=` và `/dat-lai-mat-khau?token=`.
- Một phiên khác đang làm giai đoạn 3 ở backend (ghép trận, bảng xếp hạng, xem live, báo cáo, bảo trì) trên nhánh riêng. Code sinh trong `frontend/packages/api/src/gen` có thể xung đột khi merge → chạy lại `make gen-ts`.

## Việc cần backend (đã ghi trong thiết kế mục 9)
- Số liệu sau ván (Elo/điểm/XP) chỉ đến qua sự kiện realtime, không được lưu trên `Game` → tải lại trang là mất; đề xuất backend lưu lại.
- `CatalogItem` chưa trả manifest/đường dẫn asset, và chưa có gì phục vụ thư mục `assets/` qua HTTP. Tạm thời web tự phục vụ bằng plugin Vite đọc `catalog.json` (thiết kế mục 6.8); cần báo phiên giai đoạn 3 / chủ dự án.
