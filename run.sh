#!/usr/bin/env bash
# Run the whole Monarch dev stack in Docker, then stop it.
#
#   ./run.sh            build + start, migrate + seed, follow logs; Ctrl-C stops the stack
#   ./run.sh up         build + start, migrate + seed, leave it running in the background
#   ./run.sh smoke      run the end-to-end smoke tests against the running stack
#   ./run.sh logs       follow logs of the running stack
#   ./run.sh down       stop the stack (keeps the database volume)
#   ./run.sh reset      stop the stack and delete its volumes (database is wiped)
#
# Smoke admin suites: set ADMIN_EMAIL and ADMIN_PASSWORD to an admin account of the dev DB.
set -euo pipefail

cd "$(dirname "$0")"
COMPOSE=(docker compose -f docker-compose.yml)

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mxx\033[0m %s\n' "$*" >&2; exit 1; }

wait_http() { # name url
  local name=$1 url=$2
  for _ in $(seq 1 180); do
    if curl -s -o /dev/null "$url"; then log "$name ready: $url"; return 0; fi
    sleep 2
  done
  "${COMPOSE[@]}" ps
  die "$name did not answer at $url within 6 minutes (see: ./run.sh logs)"
}

start() {
  command -v docker >/dev/null || die "docker is not installed"
  docker info >/dev/null 2>&1 || die "Docker daemon is not running"

  log "Building and starting the stack"
  "${COMPOSE[@]}" up --build -d

  wait_http "API" http://localhost:8080/
  wait_http "Web" http://localhost:5173/
  wait_http "Admin" http://localhost:5174/admin/

  log "Migrating and seeding the database"
  "${COMPOSE[@]}" run --rm migrate
  "${COMPOSE[@]}" run --rm migrate go run ./cmd/migrate seed

  cat <<EOF

  Web      http://localhost:5173
  Admin    http://localhost:5174/admin/
  API      http://localhost:8080
  Mailpit  http://localhost:8025

  Create an admin: printf '%s\n' '<password>' | docker compose exec -T api go run ./cmd/api admin create --email <email> --name <name>

EOF
}

stop() {
  log "Stopping the stack"
  "${COMPOSE[@]}" down
}

smoke() {
  # Registration is limited to 5 per hour per IP; clear the counters so the suites can register.
  "${COMPOSE[@]}" exec -T redis sh -c 'redis-cli --scan --pattern "rl:*" | xargs -r redis-cli del' >/dev/null
  local args=(-base=http://localhost:8080 -mailpit=http://localhost:8025 -count=1 -v)
  if [[ -n "${ADMIN_EMAIL:-}" && -n "${ADMIN_PASSWORD:-}" ]]; then
    args+=(-admin-email="$ADMIN_EMAIL" -admin-password="$ADMIN_PASSWORD")
  fi
  (cd backend-go && go test -tags smoke ./internal/smoke/ "${args[@]}")
}

case "${1:-run}" in
  run)
    start
    trap 'echo; stop; exit 0' INT TERM
    log "Following logs — press Ctrl-C to stop the stack"
    "${COMPOSE[@]}" logs -f --tail=20 api web admin &
    wait $!
    stop
    ;;
  up) start ;;
  smoke) smoke ;;
  logs) "${COMPOSE[@]}" logs -f --tail=50 ;;
  down) stop ;;
  reset)
    log "Stopping the stack and deleting its volumes"
    "${COMPOSE[@]}" down -v
    ;;
  -h|--help|help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "unknown command '$1' (try ./run.sh help)" ;;
esac
