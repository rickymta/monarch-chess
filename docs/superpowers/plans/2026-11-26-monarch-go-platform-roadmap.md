# Monarch Go Platform: lộ trình triển khai

**Spec:** `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`

## Thứ tự ưu tiên (đã chốt với chủ dự án, 2026-11-26)

Làm backend trước, rồi đến admin, rồi hạ tầng. **Frontend người chơi làm cuối cùng.** Bộ giao diện quân cờ và mặt bàn đang được làm lại ở chỗ khác, nên trước giai đoạn 6:

- không port hay sao chép `board.js`, `pieces.js`, `sets/`, `portraits.js`, `themes.css`;
- không tạo `packages/chess-ui` và `apps/web`.

Mỗi giai đoạn có một file kế hoạch riêng, được viết chi tiết khi giai đoạn trước đã xong, để bám đúng code thật. Cuối mỗi giai đoạn, phần mềm phải chạy được và test được độc lập.

| # | Giai đoạn | Kết quả kiểm chứng được | Spec |
|---|---|---|---|
| 1 | **Nền móng backend** | `make dev` dựng được Postgres, Redis, Mailpit và api. Qua Connect gọi được đăng ký, xác minh email, đăng nhập, quên mật khẩu, `GetMe`. WebSocket nhận được `hello`, nhận sự kiện `user:{id}` xuyên instance. Có rate limit và lệnh tạo admin đầu tiên | 7, 8.1–8.4, 8.9, 8.10 (tài khoản), 11 (dev) |
| 2 | **Lõi ván đấu** (đã xong) | Phòng riêng (mã/link), `MakeMove` có đồng hồ do server tính, worker hết giờ, huỷ ván, xin hòa, đầu hàng, xử thua khi mất kết nối, Elo, sổ điểm, cửa hàng, catalog seed. Mọi sự kiện ván đẩy qua WebSocket. Đã gồm cả tiến trình người chơi: level/XP, rank theo mùa (tháng giờ Việt Nam, chuyển mùa tự động) và đồ thưởng theo level/bậc rank (`reward_only`) | 8.5, 8.7, 8.8, 8.10 (ván/kinh tế) |
| 3 | **Ghép trận và cộng đồng** (đã xong) | Hàng đợi theo thể thức và Elo (nới dần khoảng), bảng xếp hạng có cache (gồm bảng xếp hạng rank theo mùa), xem ván live (`WatchGame`), báo cáo người chơi, chế độ bảo trì, thông báo `system` | 8.4 (khán giả), 8.6, 8.7 (BXH), 9 (báo cáo) |
| 4 | **Admin** (đã xong) | Đã có 33 RPC admin (phân quyền moderator/admin từ chối mặc định, audit log append-only cùng transaction), annul ván, cấu hình thưởng, bảo trì/banner, outbox tiến trình, số liệu live qua topic `admin` và app `apps/admin` đủ 9 khu vực; tồn đọng ở `2026-11-27-phase-4-followups.md`. Mục tiêu ban đầu: `Admin*Service` với phân quyền moderator/admin và audit log. App `frontend/apps/admin` (React + TS + Vite, shadcn/ui, TanStack Table, Recharts) có đủ các khu vực ở mục 9, nhận số liệu live qua topic `admin`. Sinh client TypeScript bằng Connect-ES. Việc chuyển từ giai đoạn 2: RPC annul ván (ghi outbox `annul` để worker tiến trình hoàn XP, điểm rank và thu hồi đồ thưởng), giao diện cấu hình thưởng (level/mùa), và màn hình xem các dòng outbox tiến trình bị lỗi | 9, 10 (admin) |
| 5 | **Hạ tầng production** | `deploy/compose.yaml` + Caddy (TLS, h2c, header bảo mật), image distroless, container `migrate`, backup `pg_dump`, `/metrics`, đăng nhập Google OIDC, Turnstile tuỳ chọn, script k6 đạt mục tiêu 2.000 WebSocket / 500 ván mỗi instance | 8.3 (Google), 8.9, 11 |
| 6 | **Frontend người chơi và chuyển đổi** | `packages/chess-ui` dùng bộ quân mới, `apps/web` có đủ trang ở mục 10, Playwright e2e cho các luồng chính, rồi commit chuyển đổi cuối: xoá code cũ, đổi `backend-go/` thành `backend/`, bỏ `.openai/` | 10, 11 (e2e), 7 (chuyển đổi) |

## Nguyên tắc xuyên suốt

- Chủ dự án tự merge vào `main` và tự push lên GitHub `origin`. Agent chỉ merge vào `develop` khi được đồng ý, và hỏi trước khi push `origin`. Tuyệt đối không push remote `openai` (push `openai/main` sẽ deploy đè site cũ) cho đến bước chuyển đổi cuối của giai đoạn 6.
- Code cũ (`backend/`, `dist/`, `drizzle/`, `scripts/`, `package.json`, `.openai/`) giữ nguyên, không sửa.
- Từ giai đoạn 1 đến 5, các luồng người chơi được kiểm bằng integration test Go (client Connect thật, Postgres và Redis thật qua testcontainers), chưa dùng trình duyệt.
