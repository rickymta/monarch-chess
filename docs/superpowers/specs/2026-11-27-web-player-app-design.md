# App người chơi `frontend/apps/web` (MVP chơi online)

> Trạng thái: **đã duyệt** (2026-11-27), chủ dự án chấp nhận các mặc định ở §10. Những chỗ ghi "(mình chốt)" là quyết định của người viết, đã được duyệt cùng tài liệu.
> Nhánh: `feature/quandh/frontend_web` (worktree `.claude/worktrees/frontend-web-bea8cc`, tách từ `develop` @ 98753e3).

## 1. Mục đích và lý do

Chủ dự án muốn **chơi được ván online thật trên trình duyệt ngay bây giờ**, "với những gì đang có", dù roadmap ban đầu để frontend sau cùng. Backend giai đoạn 1 + 2 (tài khoản, realtime, lõi ván đấu, Elo, điểm, cửa hàng, level, rank mùa, đồ thưởng) đã chạy và qua `make test` / `make smoke`. Song song, một phiên khác đang làm giai đoạn 3 ở backend (ghép trận, bảng xếp hạng, xem ván live, báo cáo, bảo trì).

Thành công = mở hai trình duyệt, hai tài khoản, một người tạo phòng, người kia vào bằng mã/link, đánh trọn một ván có đồng hồ, kết thúc thấy kết quả (Elo, điểm, XP); xem lại trong lịch sử; mua đồ, chọn loadout và thấy loadout trên bàn cờ.

## 2. Mục tiêu, ngoài phạm vi, điều cấm

### Mục tiêu (MVP — chủ dự án chưa phản đối danh sách đề xuất)
1. Tài khoản: đăng ký, đăng nhập, đăng xuất, xác minh email, gửi lại email xác minh, quên/đặt lại mật khẩu.
2. Sảnh: tạo phòng riêng (thể thức, rated/casual, chọn màu), vào phòng bằng mã hoặc link; nhắc quay lại ván đang dở (`Me.active_game_id`).
3. Ván online: bàn cờ, đồng hồ hiển thị (server quyết), biên bản nước đi (SAN), xin hòa / nhận / từ chối, đầu hàng, huỷ ván, trạng thái online của đối thủ, màn kết quả.
4. Hồ sơ: của mình (Elo theo thể thức, level/XP, rank mùa, sửa tên hiển thị/avatar, phiên đăng nhập) và hồ sơ công khai người khác.
5. Cửa hàng + bộ sưu tập + chọn loadout (quân 3D, quân 2D, bàn).
6. Lịch sử ván (`ListMyGames`) và xem lại một ván đã xong (bước qua từng nước).
7. **Bàn cờ cả 2D và 3D, có nút chuyển** (chủ dự án chọn phương án C).

### Ngoài phạm vi (làm sau)
- ~~Ghép trận, bảng xếp hạng, xem ván live, báo cáo người chơi, chế độ bảo trì: chưa có backend → ô "Sắp có" ở sảnh.~~ **Đã làm (2026-11-27, nhánh `web_community`, kế hoạch [`2026-11-27-web-community.md`](../plans/2026-11-27-web-community.md))** sau khi giai đoạn 3 có API; sảnh không còn ô "Sắp có".
- Đấu với máy, 2 người cùng máy (spec nền tảng §10 có, nhưng không cần cho mục tiêu "chơi online") (mình chốt).
- Đăng nhập Google (backend có RPC nhưng dev chưa cấu hình) (mình chốt).
- Premove, chat, âm thanh, PWA, đa ngôn ngữ.

### Điều cấm (dù chạy được vẫn tính là thất bại)
- Client tự quyết trạng thái ván. Server là nguồn sự thật: client chỉ gợi ý nước hợp lệ (chess.js) và hiển thị đồng hồ đã bù lệch; mọi phản hồi/snapshot của server ghi đè trạng thái client.
- Gửi dữ liệu nghiệp vụ qua WebSocket (server sẽ đóng kết nối 1008).
- Port mã bàn/quân cũ trong `dist/` (chủ dự án đang thiết kế lại quân). Spec nền tảng §10 nói "port `board.js`… giao diện phải giống bản cũ" — **điều này bị thay thế bởi chỉ đạo mới**: viết mới, dùng asset trong `assets/`.
- Sửa `backend-go/**`, `proto/**`, `assets/**`, `backend-go/db/assetseed/**`, `scripts/**`, `backend/`, `dist/`, `drizzle/`, `package.json` gốc, `.openai/`. Cần backend đổi → ghi vào §9 và báo chủ dự án / phiên giai đoạn 3.
- Push lên remote `openai`. Push `origin` hoặc merge vào `develop` phải hỏi chủ dự án.

## 3. Ràng buộc

- UI tiếng Việt, code/comment tiếng Anh. Responsive, dùng tốt trên điện thoại. Giữ thẩm mỹ cung đình tối của `packages/ui/src/tokens.css` (nền `#130d0e`, vàng `#e1be7a`, font Cinzel + Be Vietnam Pro).
- Theo khuôn `apps/admin`: React 19, Vite 8, Tailwind v4 (map token qua `@theme`), TanStack Router + Query, `@connectrpc/connect-query`, transport `createMonarchTransport()` (cookie HttpOnly `monarch_session`, `credentials: "include"`).
- Proxy dev đã có trong `apps/web/vite.config.ts`: `/monarch.v1.*` và `/ws` → api :8080. Stack dev: `make dev` (web :5173, admin :5174, Mailpit :8025).
- Link trong email do backend sinh: `PUBLIC_URL + "/xac-minh-email?token=…"` và `"/dat-lai-mat-khau?token=…"` (`backend-go/internal/auth/service.go:199,350`). **Web phải có đúng hai route này.**
- Code sinh `frontend/packages/api/src/gen` có thể bị nhánh giai đoạn 3 sinh lại; khi merge, chạy lại `make gen-ts`.

## 4. Các hướng đã cân nhắc (vẽ bàn cờ)

| Hướng | Được | Mất |
|---|---|---|
| A. 2D trước | Nhanh nhất, nhẹ trên điện thoại, ARIA dễ | Chưa "3D" |
| B. 3D ngay (Three.js + GLB) | Đúng chất sản phẩm | Nhiều công (camera, raycast, hiệu năng); bộ quân đang được thiết kế lại |
| **C. Cả hai, có nút chuyển** ← **chủ dự án chọn** | Có cả hai | Công ≈ A + B |

Để C không thành hai bàn cờ viết hai lần: tách **một bộ điều khiển bàn cờ dùng chung** (§6.4) và hai lớp vẽ mỏng (`Board2D`, `Board3D`) cùng nhận một props.

## 5. Hiện trạng backend mà web dựa vào (đọc code là chuẩn)

- Proto: `proto/monarch/v1/*.proto`; client TS: `@monarch/api` (`frontend/packages/api`).
- Đã làm: `AuthService` (Register/Login/Logout/VerifyEmail/ResendVerificationEmail/RequestPasswordReset/ResetPassword/ListSessions/RevokeSession), `AccountService` (GetMe, UpdateProfile, SetLoadout, GetPublicProfile), `GameService` (CreateRoom, JoinRoom, GetGame + `server_time`, MakeMove `uci`+`expected_ply`, Resign, OfferDraw, RespondDraw, Abort, ListMyGames), `ShopService` (ListCatalog công khai, Buy, GetPointHistory), `SeasonService.GetCurrentSeason`, `RealtimeService.IssueTicket`.
- Chưa làm (giai đoạn 3): matchmaking, leaderboard, `ListLiveGames`/`WatchGame`, report, maintenance.
- Luật ván (spec nền tảng §8.5): mỗi bên 30 giây đi nước đầu, quá hạn → ván bị huỷ; đồng hồ chỉ chạy sau nước thứ hai; chỉ được huỷ khi mình chưa đi nước nào; mỗi bên tối đa 1 lời xin hòa, tự hết hạn khi đối phương đi; mất kết nối 60 giây → xử thua. `Game.deadline_at` = thời điểm người đang tới lượt hết giờ.
- Thể thức mặc định: Bullet 1+0, 2+1; Blitz 3+0, 3+2, 5+0, 5+3; Rapid 10+0, 10+5, 15+10; phòng riêng có thêm "không giới hạn" (0+0, luôn casual).

## 6. Thiết kế

### 6.1 Route (slug tiếng Việt, khớp link email) (mình chốt, trừ hai route email là bắt buộc)

| Route | Trang | Cần đăng nhập |
|---|---|---|
| `/dang-nhap`, `/dang-ky` | Đăng nhập / đăng ký | không |
| `/quen-mat-khau` | Gửi email đặt lại | không |
| `/dat-lai-mat-khau?token=` | Đặt mật khẩu mới | không |
| `/xac-minh-email?token=` | Xác minh email | không |
| `/` | Sảnh | có |
| `/phong/$code` | Link mời: gọi `JoinRoom` rồi chuyển sang `/van/$id` (người tạo phòng mở link của chính mình → chuyển thẳng tới ván) | có |
| `/van/$id` | Ván đấu (đang chơi, đang chờ, hoặc xem lại khi đã xong); người không ngồi trong ván xem trực tiếp (chế độ khán giả) | không (từ web-community) |
| `/xem` | Danh sách ván ghép trận đang diễn ra | không (web-community) |
| `/bang-xep-hang?loai=&the_thuc=&trang=` | Bảng xếp hạng Elo / rank mùa theo thể thức | không (web-community) |
| `/lich-su` | Lịch sử ván | có |
| `/ho-so` | Hồ sơ của mình + phiên đăng nhập + lịch sử điểm | có |
| `/nguoi-choi/$id` | Hồ sơ công khai (nút Báo cáo: khách bấm → đăng nhập) | không (từ web-community) |
| `/cua-hang` | Cửa hàng | không bắt buộc (catalog công khai; nút Mua cần đăng nhập) |
| `/bo-suu-tap` | Đồ đang có + chọn loadout | có |

Ghi chú: `GetPublicProfile`, `ListCatalog`, `GetCurrentSeason`, `GetLeaderboard`, `ListLiveGames`, `GetGame` (ván không ở trạng thái chờ) là RPC công khai (`backend-go/internal/auth/interceptor.go`). Từ web-community, `/xem`, `/bang-xep-hang`, `/van/$id`, `/nguoi-choi/$id` mở cho khách; sảnh `/` vẫn cần đăng nhập. Khách chỉ mở socket khi đang xem một ván (`useGuestRealtime`).

Chưa đăng nhập mà vào trang cần đăng nhập → chuyển về `/dang-nhap?next=<đường dẫn cũ>`; đăng nhập xong quay lại `next` (chỉ nhận đường dẫn nội bộ bắt đầu bằng `/`). Trạng thái đăng nhập = kết quả `GetMe` (lỗi `Unauthenticated` → coi là khách). Email chưa xác minh: hiện dải nhắc + nút gửi lại. Backend **chỉ chặn ván tính Elo**: `CreateRoom`/`JoinRoom` trả `PermissionDenied` (`MsgVerifyForRated`, `backend-go/internal/game/room.go:113,212`); ván casual vẫn chơi được. Sảnh khoá công tắc "Tính Elo" khi chưa xác minh, kèm lời nhắc.

### 6.2 Khung trang
- Thanh trên: logo Monarch, liên kết Sảnh / Xem live / Xếp hạng / Cửa hàng / Bộ sưu tập / Lịch sử, chỉ báo đang tìm trận, số điểm, level, avatar → menu (Hồ sơ, Bộ sưu tập trên điện thoại, Đăng xuất). Trên điện thoại: thanh dưới 5 mục Sảnh, Xem live, Xếp hạng, Cửa hàng, Lịch sử (chủ dự án chốt khi duyệt kế hoạch web-community).
- Dải bảo trì và banner từ `GetSystemStatus` + topic `system` (`src/system/*`), toast (`PointsChanged`, `RewardGranted`, `RewardRevoked`, thông báo hệ thống chỉ có message, lỗi RPC).

### 6.3 Dữ liệu và realtime
- **TanStack Query** giữ dữ liệu server; `GetMe` là query gốc (key cố định), các sự kiện đẩy về chỉ cập nhật cache hoặc invalidate.
- **Đăng ký topic do server tự làm:** `CreateRoom`/`JoinRoom` gắn mọi kết nối của người chơi vào `game:{id}` (`backend-go/internal/game/room.go:161,255`); khi socket mới kết nối, server tự thêm topic ván đang chơi (`backend-go/internal/game/service.go:78-84`). Người tạo phòng đang chờ vẫn nhận `GameStarted`. Client không cần (và không được) gửi gì lên.
- **Một WebSocket mỗi tab** trong `RealtimeProvider`, mở khi đã đăng nhập: `IssueTicket` → `new WebSocket(<origin ws/wss>/ws?ticket=…)`. Không bao giờ gửi khung nào lên. Reconnect với backoff (1s, 2s, 5s, tối đa ~15s) và vé mới mỗi lần. Đăng xuất → đóng.
- Parse `ServerEvent` bằng `fromJson(ServerEventSchema, …)` của `@bufbuild/protobuf` (proto-JSON).
- `Hello.server_time` và mọi `server_time` khác cập nhật **độ lệch đồng hồ** `offset = server_time − Date.now()` (lấy trung bình trượt hoặc giá trị gần nhất; mình chốt: giá trị gần nhất từ phản hồi có độ trễ thấp nhất trong vài lần gần đây — builder có thể đơn giản hoá).
- **Ván đấu:** cache của `GetGame(id)` là trạng thái ván. Sự kiện `game:{id}`:
  - `MoveMade`: nếu `version` = version hiện tại + 1 → áp nước (thêm `move`, thay `fen`, `clock`, cập nhật mốc thời gian); nếu không khớp → refetch `GetGame`.
  - `GameStarted`, `GameEnded`, `DrawOffered`, `DrawDeclined`: cập nhật cache hoặc refetch (refetch là an toàn mặc định).
  - `OpponentPresence`: state riêng của trang ván.
  - Hụt `seq` theo topic, hoặc vừa reconnect → refetch `GetGame` cho ván đang mở.
- **Số liệu sau ván** (cập nhật web-community): `Game.outcome` (`GameOutcome` trong `common.proto`) lưu Elo hai bên, điểm thắng, và XP/rank mùa của chính người xem khi `progression_ready`; đọc từ các bảng sẵn có, không migration. `resultFigures()` (`src/game/result-dialog.tsx`) ưu tiên `outcome`; XP/rank lấy từ kho sự kiện khi progression chưa xong; `levelUp` và đồ thưởng vẫn chỉ có từ kho sự kiện (`GameEnded`, `ProgressionUpdated`, bộ nhớ + `sessionStorage`), nên mất khi tải lại. Lịch sử hiện delta Elo của mình; khán giả thấy delta Elo hai bên.
- Elo đối thủ: `UserSummary` không có rating → gọi `GetPublicProfile` cho đối thủ (cache theo user id), lấy rating theo `Game.category`.
- `ProgressionUpdated` (game_id, XP, level up, rank delta, đồ được/mất) → hiện trong màn kết quả của ván đó và invalidate `GetMe`.
- `PointsChanged` → cập nhật số điểm trong cache `GetMe` + toast.

### 6.4 Bộ điều khiển bàn cờ dùng chung
`useBoardController({ fen, myColor, canMove, onMove })` trả về state + handler, không phụ thuộc cách vẽ:
- `pieces` (ô → mã quân `wp…bk`), `orientation` (theo màu của mình; người ngoài / xem lại thì trắng dưới, có nút lật), `selected`, `legalTargets` (chess.js từ FEN hiện tại), `lastMove`, `checkSquare`, `pendingPromotion`.
- Tương tác: bấm chọn quân → bấm ô đích; kéo-thả trên 2D là điểm cộng (mình chốt: bấm-bấm là bắt buộc, kéo-thả 2D làm nếu kịp). Phong cấp → hộp chọn Hậu/Xe/Tượng/Mã dùng chung cho cả hai bàn.
- Đi nước: hiển thị lạc quan nước vừa đi, gọi `MakeMove{uci, expected_ply = số nước hiện có}`. Phản hồi thành công → thay bằng `Game` server trả về. Lỗi (sai lượt, `expected_ply` lệch, nước không hợp lệ, hết giờ) → refetch `GetGame`, bỏ nước lạc quan, toast ngắn.
- Khi xem lại ván đã xong: `fen` lấy từ việc phát lại danh sách nước bằng chess.js tới nước đang chọn.

### 6.5 Bàn 2D
- Lưới 8×8 bằng CSS grid, màu ô `light`/`dark`, viền `frame`/`trim` từ `theme.json` của bàn trong loadout ván (`Game.loadout.board`). Quân = ảnh WebP của bộ 2D theo màu (`white_pieces_2d` / `black_pieces_2d`).
- Đánh dấu: ô chọn, ô đi được (chấm), nước cuối, vua bị chiếu. Toạ độ a–h / 1–8 ở mép.
- ARIA: `role="grid"`, mỗi ô là nút có nhãn như "e4, Mã trắng"; điều khiển bàn phím bằng phím mũi tên + Enter.
- Co giãn theo bề rộng màn hình (vuông, tối đa theo chiều cao khả dụng).

### 6.6 Bàn 3D
- `three` dùng trực tiếp (không react-three-fiber), **lazy-load** thành chunk riêng để ai chỉ dùng 2D không phải tải Three.js.
- Bàn dựng bằng code từ 4 màu `theme.json` (64 ô + khung + viền) — repo không có model bàn 3D (mình chốt).
- Bộ quân đang được thiết kế lại → mọi thông số lấy từ dữ liệu, không fix cứng: tên node theo `manifest.nodes`, kích thước chuẩn hoá theo bounding box của từng node (đặt chân đế lên mặt ô, co vào ~80% ô nếu quá rộng). Bàn 3D làm **sau** mốc chơi được 2D (§7).
- Quân: `GLTFLoader` tải `model.glb` của bộ 3D theo màu; manifest ánh xạ mã quân → tên node gốc (`nodes`); clone node cho từng quân. Model ở thang đơn vị (chân đế rộng ~0,44, cao 0,47–0,8) → mỗi ô kích thước 1. Cache model theo bộ.
- Camera nhìn chéo từ phía người chơi, cho xoay giới hạn (OrbitControls: khoá góc nghiêng, không cho lật xuống dưới bàn, zoom giới hạn). Ánh sáng ấm hợp tông cung đình.
- Chọn ô bằng raycast; đánh dấu giống 2D (ô sáng, chấm, nước cuối, chiếu). Animation trượt quân ngắn (~150 ms) là điểm cộng.
- Không có WebGL → tự dùng 2D, ẩn nút chuyển.

### 6.7 Nút chuyển 2D/3D
Trên trang ván (và xem trước trong bộ sưu tập). Lưu lựa chọn trong `localStorage` theo thiết bị. Mặc định: 3D nếu màn hình ≥ 768 px và có WebGL, ngược lại 2D (mình chốt).

### 6.8 Asset (đồ cửa hàng)
Hiện trạng: **chưa có gì phục vụ thư mục `assets/` qua HTTP** (backend không, Caddy chỉ phục vụ `apps/*/dist`), và `CatalogItem` không có đường dẫn/manifest.

Giải pháp tạm (mình chốt):
- Một plugin Vite trong `apps/web` **đọc** (không sửa) `backend-go/db/assetseed/catalog.json` và thư mục `assets/`:
  - dev: phục vụ `/catalog-assets/<kind>/<id>/v<n>/…` thẳng từ `assets/`;
  - build: copy các tệp vào `dist/catalog-assets/…` và sinh `dist/catalog-assets/manifest.json` = `{ [id]: { kind, version, format, manifest } }` (đường dẫn đã đổi sang URL).
  - Không dùng tiền tố `/assets/` vì Vite build đã dùng `dist/assets/` và Caddy gắn cache immutable cho nó.
- Đặt tất cả sau một lớp nhỏ `catalog/assets.ts` (`pieceImageUrl(setId, code)`, `pieceModel(setId)`, `boardTheme(boardId)`) để khi backend có API asset thì chỉ thay lớp này. Danh sách đồ không đổi lúc chạy (admin API không có lệnh tạo đồ, `proto/monarch/v1/admin_catalog.proto:10-12`) nên phản chiếu `catalog.json` lúc build là an toàn.
- Web tải `manifest.json` một lần (query), từ `id` trong loadout suy ra URL.
- `deploy/docker/proxy.Dockerfile` hiện chỉ copy `frontend/` → phải thêm copy `assets/` và `backend-go/db/assetseed/catalog.json` vào stage build frontend (sửa được, không thuộc vùng cấm). Dev compose đã mount cả repo nên không cần sửa.
- Khi backend có API trả manifest (§9) thì bỏ plugin này.

### 6.9 Các trang
- **Sảnh:** thẻ "Tạo phòng" (lưới nút thể thức theo nhóm Bullet/Blitz/Rapid + "Không giới hạn"; công tắc Tính Elo — tắt và khoá khi không giới hạn; chọn màu Trắng/Đen/Ngẫu nhiên) → `CreateRoom` → `/van/$id` ở trạng thái chờ, hiện mã phòng + nút chép link `/phong/<code>`. Thẻ "Vào phòng" (ô nhập mã) → `JoinRoom`. Nếu `active_game_id` khác rỗng → thẻ nổi "Bạn đang có ván dở — Quay lại". Thẻ "Sắp có": Ghép trận, Xem ván live, Bảng xếp hạng.
- **Ván:** bố cục desktop: bàn giữa, cột phải gồm đồng hồ + tên/Elo đối thủ (trên), biên bản, nút hành động, đồng hồ + tên mình (dưới). Điện thoại: thanh đối thủ + đồng hồ trên bàn, thanh mình dưới bàn, biên bản cuộn ngang, nút hành động ở hàng cuối. Trạng thái:
  - Chờ đối thủ: mã phòng, chép link, nút huỷ.
  - Đang chơi: đồng hồ người tới lượt đếm lùi theo `deadline_at − (Date.now() + offset)`, bên kia đứng yên ở `clock.*_ms`; trước nước thứ hai hiện đếm ngược 30 giây "đi nước đầu"; < 10 giây đổi màu cảnh báo. Ván không giới hạn: ẩn đồng hồ. Nút: Xin hòa (khoá khi đang có lời mời của mình), Đầu hàng (xác nhận), Huỷ ván (chỉ khi mình chưa đi nước nào). Lời mời hòa của đối thủ: hộp Đồng ý / Từ chối. Đối thủ mất kết nối: nhãn "Đối thủ mất kết nối" (+ đếm 60 giây nếu đơn giản).
  - Kết thúc: hộp kết quả (thắng/thua/hòa + lý do tiếng Việt theo `Termination`, thay đổi Elo, điểm, XP/level up, rank mùa, đồ thưởng nếu có), nút "Về sảnh", "Xem lại".
  - Xem lại: thanh điều khiển đầu / lùi / tới / cuối, bấm nước trong biên bản để nhảy.
- **Lịch sử:** danh sách phân trang (đối thủ, màu, thể thức, kết quả, lý do, ngày) → `/van/$id`.
- **Hồ sơ:** avatar + tên (sửa được; avatar là một trong `pawn knight bishop rook queen king`, `backend-go/internal/account/normalize.go:17`, repo không có ảnh avatar → vẽ bằng biểu tượng quân), email + trạng thái xác minh, điểm, level + thanh XP, Elo 3 thể thức, rank mùa 3 thể thức (bậc Tốt→Vua + phân hạng + điểm) kèm thời gian mùa (`GetCurrentSeason`), danh sách phiên đăng nhập (thu hồi), lịch sử điểm (`GetPointHistory`). Hồ sơ công khai: phần không riêng tư + số ván.
- **Cửa hàng:** tab Quân 3D / Quân 2D / Bàn; thẻ có ảnh xem trước (2D: ảnh vua+hậu; bàn: ô màu; 3D: ảnh tĩnh render sẵn hoặc biểu tượng — mình chốt: biểu tượng chung, xem trước 3D sống chỉ khi bấm vào thẻ), giá, trạng thái Đã có / Chỉ nhận qua thưởng (`reward_only`) / Mua. Mua → hộp xác nhận → `Buy` → cập nhật điểm.
- **Bộ sưu tập:** đồ đã có lấy từ `ListCatalog` (trường `owned` có khi đã đăng nhập, `backend-go/internal/shop/service.go:62,75`; `GetMe` không có danh sách đồ) , theo 3 nhóm, đánh dấu đang dùng, bấm để chọn → `SetLoadout`; khung xem trước bàn với loadout đang chọn (2D/3D).

### 6.10 Cấu trúc code (mình chốt, builder chỉnh được)
```
apps/web/src/
  main.tsx, App.tsx, router.tsx, index.css
  lib/        transport, auth (useMe, requireAuth), clock-offset, termination labels, time-control presets
  realtime/   RealtimeProvider, event reducer (pure, có test)
  catalog/    manifest query, url helpers
  board/      useBoardController, Board2D, Board3D (lazy), PromotionDialog, BoardSwitch
  game/       GamePage, Clock, MoveList, GameActions, ResultDialog, ReplayControls
  pages/      auth/*, lobby, history, profile, public-profile, shop, collection
  components/ layout, toast, ui (button, card, input, dialog…)
vite-plugin-catalog-assets.ts
```
Thư viện thêm: `chess.js`, `three` (+ `@types/three`), các gói đã có ở admin (Tailwind, TanStack, connect-query, lucide-react, clsx/tailwind-merge). Component UI nhỏ tự viết theo kiểu shadcn như admin.

### 6.11 Kiểm thử
- Vitest + Testing Library: reducer sự kiện realtime (áp `MoveMade` đúng version, refetch khi lệch), toán đồng hồ hiển thị (offset, trước/sau nước thứ hai, không giới hạn), `useBoardController` (nước hợp lệ, phong cấp, lạc quan + hoàn tác), nhãn `Termination`, guard `next`, các form auth với transport giả (`createRouterTransport` của connect).
- Kiểm tra tay trên stack dev: hai trình duyệt (một cửa sổ ẩn danh), đăng ký hai tài khoản (lấy email xác minh ở Mailpit :8025), tạo phòng 1+0 hoặc 3+2, vào bằng link, đánh tới chiếu hết; thử thêm xin hòa, đầu hàng, huỷ, đóng tab một bên rồi mở lại (reconnect + snapshot), hết giờ; thử 2D và 3D, thử khổ điện thoại.
- Điều kiện xong: `pnpm -r build`, `pnpm -r test`, `make test` qua; ván trọn vẹn giữa hai trình duyệt chạy được; commit trên nhánh này.

## 7. Thứ tự làm đề xuất (cho bước lập kế hoạch)
1. Khung app (Tailwind, router, layout, transport, auth guard) + các trang auth.
2. Plugin asset + manifest; RealtimeProvider + reducer.
3. Bộ điều khiển bàn cờ + Bàn 2D.
4. Sảnh + trang ván (đồng hồ, biên bản, hành động, kết quả, xem lại) → **mốc: chơi được ván 2D giữa hai trình duyệt**.
5. Bàn 3D + nút chuyển.
6. Hồ sơ, lịch sử, cửa hàng, bộ sưu tập.
7. Sửa `proxy.Dockerfile`, kiểm thử tay toàn bộ, build/test.

## 8. Để lại cho builder
- Chi tiết giao diện (khoảng cách, biểu tượng, hiệu ứng) trong giới hạn token màu/font hiện có.
- Cách làm mượt đồng hồ, chiến lược backoff, có làm kéo-thả 2D / animation 3D hay không.
- Kiểm tra trong code backend: mã lỗi Connect của từng trường hợp (chưa xác minh email, sai lượt, `expected_ply` lệch, phòng đầy/không tồn tại, đã có ván dở) để hiện thông báo tiếng Việt đúng; `GetGame` có cho người ngoài ván xem không; `GetPublicProfile` có cần đăng nhập không.

## 9. Việc cần backend (không tự làm — báo chủ dự án / phiên giai đoạn 3)
1. **Asset cho client:** `CatalogItem` (hoặc một RPC mới) trả `version`, `format` và manifest/URL; và một nơi phục vụ tệp asset (route tĩnh ở api hoặc Caddy). Khi có thì bỏ plugin Vite ở §6.8.
2. **[Đã làm — web-community Task 1]** **Lưu số liệu sau ván:** `Game` (hoặc `ListMyGames`) trả thay đổi Elo, điểm, XP của ván đã xong, để màn kết quả sau khi tải lại trang và lịch sử luôn hiện được. Thêm rating vào `UserSummary` trong `Game` (hoặc rating tại thời điểm ván) để khỏi gọi `GetPublicProfile` cho đối thủ.
3. **[Đã làm — web-community Task 2]** **`GetPublicProfile` không trả `ratings` và `games_played`** (`backend-go/internal/account/service.go:288` chỉ điền `user`, `created_at`, `progress`, `season_ranks`), kể cả sau ván tính Elo — phát hiện khi chơi thử 2026-11-27. Hệ quả: thanh người chơi không hiện Elo đối thủ, hồ sơ công khai không có Elo/số ván. Web đã sẵn sàng đọc hai trường này khi backend điền.
4. (Ghi thêm trong lúc làm nếu phát hiện.)

## 10. Câu hỏi còn mở cho chủ dự án
1. Duyệt các quyết định "(mình chốt)", nhất là plugin asset tạm (§6.8) và việc sửa `deploy/docker/proxy.Dockerfile`.
2. Bàn 3D làm ngay với bộ GLB hiện tại (đã tính chuẩn hoá theo manifest), hay chờ bộ quân thiết kế lại xong? Mặc định nếu không ai trả lời: làm ngay, sau mốc 2D.
3. Màn kết quả "có thì hiện, thiếu thì thôi" cho Elo/điểm/XP (§6.3) có chấp nhận được không, hay cần backend lưu lại (§9.2)?
