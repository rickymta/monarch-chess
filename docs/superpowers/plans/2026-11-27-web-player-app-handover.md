# Bàn giao: app người chơi `frontend/apps/web`

> Cập nhật: 2026-11-27 — **đã xong cả 11 task của kế hoạch, qua review từng task và review toàn nhánh**. Chưa push, chưa merge.

## Vị trí
- Worktree: `.claude/worktrees/frontend-web-bea8cc`, nhánh `feature/quandh/frontend_web`, tách từ `develop` @ 98753e3.
- Thiết kế (đã duyệt): [`docs/superpowers/specs/2026-11-27-web-player-app-design.md`](../specs/2026-11-27-web-player-app-design.md)
- Kế hoạch: [`2026-11-27-web-player-app.md`](2026-11-27-web-player-app.md)
- Không push remote `openai`. Push `origin` / merge vào `develop` phải hỏi chủ dự án.

## Đã có gì
| Phần | Ở đâu |
|---|---|
| Khung app, route tiếng Việt, guard đăng nhập (`beforeLoad`), layout desktop + thanh tab điện thoại | `src/router.tsx`, `src/lib/auth.tsx`, `src/components/layout.tsx` |
| Đăng ký, đăng nhập, đăng xuất, xác minh email, quên/đặt lại mật khẩu, dải nhắc xác minh | `src/pages/auth/*`, `src/components/verify-banner.tsx` |
| Hết phiên / đăng xuất: dọn cache, chuyển về `/dang-nhap?next=…`, ngắt realtime | `src/lib/session.ts` |
| Asset catalog: plugin Vite đọc `catalog.json` + `assets/` (chỉ đọc), phục vụ `/catalog-assets/…` | `vite-plugin-catalog-assets.ts`, `src/catalog/*` |
| Realtime: vé mới mỗi lần nối, backoff, `seq` theo topic, snapshot `GetGame` khi Hello/hụt, bù lệch đồng hồ | `src/realtime/*` |
| Bộ điều khiển bàn cờ dùng chung; bàn 2D (ARIA, bàn phím); bàn 3D three.js tải lười, nút 2D/3D | `src/board/*`, `src/board/three/*` |
| Luật hiển thị: đồng hồ, nhãn kết quả, thể thức, quyền thao tác | `src/game/{clock,labels,presets,permissions,rules}.ts` |
| Sảnh, link mời `/phong/$code`, trang ván (chờ, đang chơi, kết quả, xem lại, lật bàn) | `src/pages/lobby.tsx`, `src/pages/join-room.tsx`, `src/game/*` |
| Hồ sơ, hồ sơ công khai, lịch sử ván | `src/pages/{profile,public-profile,history}.tsx` |
| Cửa hàng, bộ sưu tập, chọn loadout | `src/pages/{shop,collection}.tsx` |
| Build production kèm asset; Caddy cache + 404 cho `/catalog-assets/*` | `deploy/docker/proxy.Dockerfile`, `deploy/Caddyfile` |

## Đã kiểm tra
- `make test` qua (đối chiếu 98 mục catalog, Go 21 package, web 189 test, admin 1, api 3), stderr test sạch; `pnpm -r build`, `pnpm lint`, `caddy validate` qua; image proxy có đủ 451 tệp ở `/srv/web/catalog-assets`; three.js nằm ở chunk riêng.
- Chơi tay trên stack dev (API `develop` @ 98753e3) giữa hai trình duyệt: đăng ký + xác minh qua Mailpit; tạo phòng tính Elo, vào bằng link và bằng mã; chiếu hết (Elo ±20, điểm, XP, hạng mùa, toast); xin hòa/từ chối; đầu hàng; huỷ ván; tải lại giữa ván; ván không giới hạn; đi quân bằng chuột trên bàn 3D; mua đồ, đổi loadout; đăng xuất (không còn thử lại vé); bố cục 1024×768 có dải nhắc và 375×812.
- Cách chạy thử khi API dev đang chạy từ checkout chính: chạy web của worktree ở cổng khác với một file cấu hình tạm ghi đè header `Origin` thành `http://localhost:5173` cho proxy `/monarch.v1.` và `/ws` (API chỉ nhận origin 5173/5174). Dùng `localhost` và `127.0.0.1` để có hai phiên cookie riêng.

## Việc cần backend (thiết kế §9 — chưa làm, thuộc phiên giai đoạn 3 / chủ dự án)
1. `CatalogItem` (hoặc RPC mới) trả version/format/manifest + nơi phục vụ tệp asset. Khi có thì thay lớp `src/catalog/assets.ts`, bỏ plugin.
2. Lưu thay đổi Elo/điểm/XP của ván trên `Game`/`ListMyGames` (hiện chỉ có trong sự kiện; tải lại trang là mất ở màn kết quả).
3. `GetPublicProfile` không điền `ratings`, `games_played` (`backend-go/internal/account/service.go:288`) → thanh đối thủ không có Elo, hồ sơ công khai hiện "—".

## Quyết định người làm đã tự chốt (kiểm lại nếu thấy sai)
1. `useBoardController` nhận thêm `lastUci?` — kế hoạch dùng nhưng chữ ký thiếu. Sai thì: bỏ một tham số tuỳ chọn.
2. Kind trong seed là `boards`; `ManifestEntry.kind` dùng `board`. Sai thì: đổi tên.
3. Sau nước đi mà tổng số nước < 2 thì gọi lại `GetGame` (hạn đi nước đầu do server cấu hình, `MoveMade` không có deadline). Sai thì: thêm một lần `GetGame` mỗi ván.
4. Parse sự kiện với `ignoreUnknownFields: true` để chịu được trường mới của giai đoạn 3. Sai thì: không tốn gì.
5. Bàn 3D: một tỉ lệ cho cả bộ quân (theo quân rộng nhất trong 12 node), thay vì từng quân như kế hoạch ghi (làm sai tỉ lệ giữa các quân). Sai thì: chỉnh lại hệ số.
6. Sửa `deploy/Caddyfile` (cache + 404 cho `/catalog-assets/*`) dù kế hoạch chỉ nêu Dockerfile. Sai thì: bỏ một khối `handle`.
7. Theo dữ liệu backend: điểm thưởng sau ván chỉ hiện cho người thắng (`points_awarded` là điểm của người thắng); ván không giới hạn vẫn đếm ngược 30 giây nước đầu (server vẫn áp dụng); phiên hết hạn trên trang công khai cũng chuyển về đăng nhập.

## Lỗi nhỏ còn để lại (review đánh giá có thể chờ)
- Truy cập: `Dialog` chưa bẫy focus; menu avatar chưa đóng bằng Escape/bấm ra ngoài; tab cửa hàng thiếu tabpanel/phím mũi tên; bàn không tương tác chưa có `aria-disabled`; chưa có dấu hiệu nhìn thấy khi chưa tới lượt (ván không giới hạn).
- Guard chuyển về đăng nhập ngay khi getMe đã lỗi `Unauthenticated` trong cache (trường hợp đăng nhập ở tab khác); đăng xuất khi phiên đã hết hạn về `/dang-nhap` không kèm `next`; `join-room` và `issueTicket` gọi client trực tiếp nên không qua bộ xử lý lỗi chung.
- Bàn 3D: `dispose()` hình học/texture dùng chung làm bàn khác phải tải lại (chỉ tốn công); template bỏ transform của node cha; `board/three/scene.ts` dài 537 dòng.
- Đồng hồ: ván ≥ 2 nước thiếu `deadlineAt` hiện 0:00; `formatClock(NaN)`.
- Plugin asset: build chưa kiểm tra đường dẫn là thư mục; kind lạ bị coi là bàn; thiếu `catalog.json` khi dev trả 500.
- Caddy (có từ trước): thiếu `/assets/*.js` thì trả `index.html` với cache immutable một năm. Admin build còn cảnh báo chunk > 500 kB.
- Test: một số luồng còn mỏng (preview 3D, số dư sau khi mua, các nhánh lỗi trang auth).

## Bước tiếp theo
1. Chủ dự án xem và quyết định push `origin` / mở PR / merge vào `develop`.
2. Khi merge cùng nhánh giai đoạn 3: xung đột ở `frontend/packages/api/src/gen` thì chạy lại `make gen-ts`. Khi có ghép trận, bảng xếp hạng, xem live thì thay các ô "Sắp có" ở sảnh.
3. Khi backend làm xong 3 việc ở trên: bỏ plugin asset, hiện Elo đối thủ, màn kết quả đọc số liệu từ `Game`.
