# Quy ước bộ khung (scaffold contract)

Bộ khung dựng sẵn cấu trúc cho toàn bộ ứng dụng theo spec `docs/superpowers/specs/2026-11-26-monarch-go-platform-design.md`, **chưa có nghiệp vụ**. Mọi RPC trả `Unimplemented`. Tài liệu này là quy ước chung giữa các phần, để các phần dựng song song vẫn khớp nhau.

## Nguyên tắc
- **Không sửa và không xoá code cũ:** `backend/`, `dist/`, `drizzle/`, `scripts/`, `package.json`, `package-lock.json`, `drizzle.config.ts`, `.openai/`.
- **Không đụng tới giao diện quân cờ:** không port `board.js`, `pieces.js`, `sets/`, `portraits.js`, `themes.css`.
- Không commit (orchestrator sẽ commit). Không push.
- Text hiển thị cho người dùng viết bằng tiếng Việt. Code, tên biến và comment viết bằng tiếng Anh.

## Phiên bản
Go 1.27 · Node 26 · pnpm 9.15 · PostgreSQL 17 (`postgres:17-alpine`) · Redis 7 (`redis:7-alpine`) · Caddy 2 (`caddy:2-alpine`) · Mailpit (`axllent/mailpit`).

## Cây thư mục
```
proto/monarch/v1/            # .proto, package monarch.v1
buf.yaml                     # buf v2, module path proto
buf.gen.go.yaml              # sinh Go → backend-go/gen
buf.gen.ts.yaml              # sinh TS → frontend/packages/api/src/gen
backend-go/                  # Go module "monarch/backend"
  cmd/api/  cmd/migrate/
  internal/...  db/migrations/  db/queries/  sqlc.yaml  .air.toml
  gen/monarch/v1/            # code sinh ra, có commit
frontend/                    # pnpm workspace
  apps/admin/  apps/web/  packages/api/  packages/ui/
deploy/
  docker/api.Dockerfile  docker/api.dev.Dockerfile  docker/proxy.Dockerfile
  compose.yaml  compose.dev.yaml  Caddyfile  .env.example
Makefile                     # ở thư mục gốc
```

## Proto
- `package monarch.v1;` với `option go_package = "monarch/backend/gen/monarch/v1;monarchv1";`
- Các service khớp spec mục 8.2: `AuthService`, `AccountService`, `GameService`, `MatchmakingService`, `LeaderboardService`, `ShopService`, `ReportService`, `RealtimeService`. Admin gồm `AdminUserService`, `AdminGameService`, `AdminReportService`, `AdminCatalogService`, `AdminSettingsService`, `AdminStatsService`, `AdminAuditService`.
- Sự kiện WebSocket: message `ServerEvent { string topic; uint64 seq; oneof payload {...} }` trong `realtime.proto`. Mỗi loại sự kiện ở spec 8.4 là một message riêng, kể cả `Hello{connection_id, server_time}`.
- Đường dẫn Connect có dạng `/monarch.v1.<Service>/<Method>`.
- Code Go sinh bằng `protoc-gen-go` + `protoc-gen-connect-go`. Code TS sinh bằng `@bufbuild/protoc-gen-es` v2 (Connect-ES v2 chỉ cần plugin này).

## Biến môi trường (api)
| Biến | Mặc định dev | Ý nghĩa |
|---|---|---|
| `HTTP_ADDR` | `:8080` | Connect/gRPC (h2c) + `/ws` + `/healthz` + `/readyz` |
| `METRICS_ADDR` | `:9090` | Prometheus `/metrics` (chỉ mạng nội bộ) |
| `DATABASE_URL` | `postgres://monarch:monarch@postgres:5432/monarch?sslmode=disable` | |
| `REDIS_URL` | `redis://redis:6379/0` | |
| `PUBLIC_ORIGINS` | `http://localhost:5173,http://localhost:5174` | danh sách Origin hợp lệ, phân cách bằng dấu phẩy |
| `COOKIE_SECURE` | `false` | `true` ở production |
| `SMTP_ADDR` | `mailpit:1025` | |
| `MAIL_FROM` | `Monarch <no-reply@monarch.local>` | |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `BOOTSTRAP_ADMIN_EMAIL` | (rỗng) | |

Riêng proxy (production) dùng thêm `DOMAIN`, ví dụ `chess.example.com`. Postgres dùng `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`.

## Cổng
api 8080 · metrics 9090 · postgres 5432 · redis 6379 · mailpit SMTP 1025 và UI 8025 · web dev 5173 · admin dev 5174 · proxy 80/443.

## HTTP của api
- `GET /healthz` → `200 ok` (tiến trình còn sống).
- `GET /readyz` → `200` nếu ping được cả Postgres và Redis, ngược lại `503`.
- `GET /ws` → khung chưa làm, trả `501`.
- Mọi Connect handler được mount và trả `connect.CodeUnimplemented`.

## Lệnh
- `backend-go/cmd/api`: chạy server.
- `backend-go/cmd/migrate`: `migrate up|down|status`, dùng goose với migration nhúng (`embed`) từ `backend-go/db/migrations`.
- Image `api` chứa cả `/app/api` và `/app/migrate`.
- Công cụ Go (buf, sqlc, air) khai báo bằng `tool` trong `backend-go/tools.mod`, chạy qua `go tool -modfile=tools.mod <name>`. `protoc-gen-go` và `protoc-gen-connect-go` khai báo trong `backend-go/go.mod`. goose là thư viện (dependency thường trong `go.mod`), được `cmd/migrate` gọi, không phải tool. Máy dev chỉ cần cài Go.

## Make targets (ở thư mục gốc)
| Target | Lệnh |
|---|---|
| `make gen` | `gen-go` + `gen-ts` |
| `make gen-go` | sinh Go từ proto (+ sqlc) |
| `make gen-ts` | sinh TS từ proto (cần đã chạy `pnpm install` trong `frontend/`) |
| `make test` | `cd backend-go && go test ./...` + `cd frontend && pnpm -r test` |
| `make build` | `go build ./...` + `pnpm -r build` |
| `make dev` | `docker compose -f deploy/compose.dev.yaml up --build` |
| `make dev-down` | `docker compose -f deploy/compose.dev.yaml down` |
| `make migrate` | chạy `migrate up` trong container api dev |

## Frontend
- **Workspace:** `frontend/pnpm-workspace.yaml` gồm `apps/*` và `packages/*`.
- **Tên package:** `@monarch/admin`, `@monarch/web`, `@monarch/api`, `@monarch/ui`.
- **Admin:** Vite + React + TS, `base: '/admin/'`, dev port 5174. Build ra `frontend/apps/admin/dist`.
- **Web:** Vite + React + TS, `base: '/'`, dev port 5173. Build ra `frontend/apps/web/dist`. Hiện chỉ là trang giữ chỗ.
- **Dev proxy (Vite):** `/monarch.v1.` và `/ws` (có ws) trỏ về `VITE_API_PROXY`, mặc định `http://localhost:8080`; trong Docker là `http://api:8080`.
- **`@monarch/api`** export `createMonarchTransport(baseUrl?: string)` (dùng `createConnectTransport` của `@connectrpc/connect-web`, `credentials: 'include'`) và re-export code sinh ra.

## Proxy (production)
Caddy phục vụ:
- `/admin/*` → static admin (có SPA fallback về `/admin/index.html`);
- `/monarch.v1.*` và `/ws` → `api:8080`, upstream dùng h2c;
- còn lại → static web (SPA fallback).

Kèm các header bảo mật: CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`.
