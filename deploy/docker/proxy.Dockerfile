# syntax=docker/dockerfile:1
# Build context: repo root.  docker build -f deploy/docker/proxy.Dockerfile .
FROM node:26-alpine AS frontend
RUN npm i -g pnpm@9.15.0
WORKDIR /src/frontend
COPY frontend/ ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
# Asset catalog for the web app's Vite plugin (repoRoot = ../../.. from the plugin).
COPY assets/ /src/assets/
COPY backend-go/db/assetseed/catalog.json /src/backend-go/db/assetseed/catalog.json
RUN pnpm --filter @monarch/web --filter @monarch/admin build

FROM caddy:2-alpine
COPY --from=frontend /src/frontend/apps/web/dist /srv/web
COPY --from=frontend /src/frontend/apps/admin/dist /srv/admin
COPY deploy/Caddyfile /etc/caddy/Caddyfile
