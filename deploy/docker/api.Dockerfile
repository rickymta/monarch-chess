# syntax=docker/dockerfile:1
# Build context: repo root.  docker build -f deploy/docker/api.Dockerfile .
FROM golang:1.27 AS builder
WORKDIR /src/backend-go

# Cache dependency download separately from source.
COPY backend-go/go.mod backend-go/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY backend-go/ ./
ENV CGO_ENABLED=0
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -ldflags "-s -w" -o /app/api ./cmd/api && \
    go build -trimpath -ldflags "-s -w" -o /app/migrate ./cmd/migrate

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=builder /app/api /app/api
COPY --from=builder /app/migrate /app/migrate
USER nonroot
EXPOSE 8080 9090
# No HEALTHCHECK here: distroless has no shell/curl. Liveness/readiness is probed
# from outside (Caddy active health checks on /readyz, see deploy/Caddyfile).
ENTRYPOINT ["/app/api"]
