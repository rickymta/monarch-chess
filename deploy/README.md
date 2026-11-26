# Triển khai Monarch

Mọi lệnh chạy từ thư mục gốc repo.

## Chạy dev

```sh
make dev          # postgres, redis, mailpit, migrate, api (air), web, admin
make dev-down
# catalog asset tự nạp sau migrate ở mỗi lần khởi động (service `seed`, idempotent); `make seed` để chạy lại thủ công
make migrate      # chạy lại migrate up khi thêm migration
```

| Dịch vụ | Địa chỉ |
|---|---|
| web | http://localhost:5173 |
| admin | http://localhost:5174/admin/ |
| api (Connect) | http://localhost:8080 (`/healthz`, `/readyz`) |
| metrics | http://localhost:9090/metrics |
| Mailpit UI | http://localhost:8025 |
| Postgres / Redis | localhost:5432 / localhost:6379 |

Lần chạy đầu `web`/`admin` tải pnpm và cài dependency nên hơi lâu; `node_modules` nằm trong volume riêng nên không đụng thư mục trên máy.

## Kiểm tra nhanh

Smoke test chạy đầu-cuối trên stack dev đang chạy: đăng ký, đọc thư xác minh qua API của Mailpit, `VerifyEmail`, `Login` (client native, không Origin), `GetMe`, `IssueTicket`, rồi mở `/ws` và chờ khung `hello`.

```sh
make dev          # terminal 1 (hoặc: docker compose -f deploy/compose.dev.yaml up -d --build)
curl -sf http://localhost:8080/readyz   # chờ trả "ready"
make seed         # chạy lại thủ công; catalog đã tự nạp mỗi lần khởi động (xem bên dưới)
make smoke        # PASS nếu cả luồng chạy được
```

Mailpit UI (http://localhost:8025) sẽ có thư "Xác minh email Monarch". Kiểm tra thêm quyền admin: tạo admin bằng `docker compose -f deploy/compose.dev.yaml exec -T api go run ./cmd/api admin create ...` (thêm `-T` khi đưa mật khẩu qua stdin bằng pipe), rồi chạy `go test -tags smoke ./internal/smoke/ -run TestAdminRole -admin-email=... -admin-password=...` trong `backend-go/`.

## Production lần đầu (một VPS)

1. Trỏ DNS bản ghi A/AAAA của tên miền về IP VPS; mở cổng 80, 443 (TCP và UDP).
2. `cp deploy/.env.example deploy/.env`, sửa `DOMAIN`, `POSTGRES_PASSWORD` (và `DATABASE_URL` cho khớp), SMTP thật.
3. `make prod-up`. Caddy tự xin chứng chỉ TLS. Thứ tự khởi động: postgres + redis khoẻ, rồi `migrate` chạy xong, rồi `seed` (nạp catalog asset mặc định) chạy xong, rồi `api`. `seed` idempotent (`ON CONFLICT DO NOTHING`), chạy ở mỗi lần khởi động và giữ nguyên chỉnh sửa của admin.
4. Kiểm tra: `docker compose -f deploy/compose.yaml --env-file deploy/.env ps` và `https://<DOMAIN>/`.

Tăng số bản sao api: đặt `API_REPLICAS=2` trong `.env` rồi `make prod-up`. Caddy phân tải qua DNS nội bộ của Docker.

### Tạo admin đầu tiên

Image api là distroless (không có shell), `ENTRYPOINT` là `/app/api`, nên đối số của `docker compose run --rm api` chính là lệnh con.

Cách 1: tạo admin mới với mật khẩu sinh ngẫu nhiên (20 ký tự, in ra **một lần duy nhất**, hãy lưu lại ngay):

```sh
docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm api admin create --email you@example.com --name "Admin" --generate-password
```

Hoặc truyền mật khẩu qua stdin (một dòng; cần `-T` để không cấp TTY):

```sh
printf '%s\n' 'mat-khau-cua-ban' | docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm -T api admin create --email you@example.com --name "Admin"
```

Email đã có tài khoản thì lệnh báo lỗi; dùng `admin promote` để nâng quyền tài khoản đó:

```sh
docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm api admin promote --email you@example.com
```

Cách 2: đặt `BOOTSTRAP_ADMIN_EMAIL` trong `.env` (tài khoản phải có email đã xác minh). Khi api khởi động, nếu hệ thống chưa có admin nào và người dùng có email đó đã đăng ký thì được nâng lên admin (ghi log `info`). Chưa đăng ký (hoặc chưa xác minh email) thì chỉ ghi log `warn`, không tự tạo tài khoản.

## Backup PostgreSQL

Cron hằng ngày lúc 03:00 (sửa đường dẫn repo và thư mục lưu):

```cron
0 3 * * * cd /opt/monarch && docker compose -f deploy/compose.yaml --env-file deploy/.env exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > /var/backups/monarch/$(date +\%F).dump
```

Nên giữ N bản gần nhất và chép ra ngoài VPS (rsync, object storage).

Khôi phục (dừng api trước):

```sh
docker compose -f deploy/compose.yaml --env-file deploy/.env stop api
docker compose -f deploy/compose.yaml --env-file deploy/.env exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < /var/backups/monarch/2026-11-26.dump
docker compose -f deploy/compose.yaml --env-file deploy/.env start api
```

## Nâng cấp

```sh
git pull
make prod-up      # build lại image, chạy migrate rồi khởi động lại api/proxy
```

Nên backup trước khi nâng cấp có migration. Redis chỉ giữ trạng thái tạm (AOF bật nhưng không bắt buộc bền vững).

## Ghi chú vận hành

- **Healthcheck api:** image distroless không có shell/curl nên compose không có healthcheck cho `api`. `api` chỉ chờ `seed` (sau `migrate`), postgres và redis. Kiểm tra từ ngoài: `/readyz` (200 khi Postgres và Redis ổn). Caddy dùng upstream động và tự thử lại khi một bản sao chưa sẵn sàng (`lb_try_duration`).
- **h2c và WebSocket:** `/monarch.v1.*` đi h2c tới api; `/ws` đi HTTP/1.1 riêng vì handshake Upgrade không chạy qua h2c.
- Chỉ `proxy` công bố cổng ra ngoài. `api:9090` (/metrics) chỉ truy cập được trong mạng compose.
