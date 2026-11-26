# Dev image: source is bind-mounted at /src by compose.dev.yaml, air rebuilds on change.
FROM golang:1.27
WORKDIR /src/backend-go
CMD ["go", "tool", "-modfile=tools.mod", "air", "-c", ".air.toml"]
