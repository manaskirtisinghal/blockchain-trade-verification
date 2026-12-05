# TradeChain event indexer + read API (Go, Gin, pure-Go SQLite).
# Build context: code/indexer
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN go test ./... \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/indexer ./cmd/indexer

FROM alpine:3.22
RUN adduser -D -u 10001 indexer && mkdir -p /data && chown indexer:indexer /data
COPY --from=build /out/indexer /usr/local/bin/indexer
USER indexer
ENV HTTP_ADDR=0.0.0.0:8081 \
    DB_PATH=/data/indexer.db \
    DEPLOYMENT_FILE=/shared/deployment.json
EXPOSE 8081
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
    CMD wget -q -O /dev/null http://127.0.0.1:8081/health || exit 1
ENTRYPOINT ["/usr/local/bin/indexer"]
