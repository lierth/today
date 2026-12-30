# Stage 1: Build the React web bundle
FROM node:22-alpine AS web
WORKDIR /src

RUN corepack enable

COPY package.json ./
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml frontend/.npmrc ./frontend/
COPY frontend/shared/package.json ./frontend/shared/
COPY frontend/web/package.json ./frontend/web/
COPY frontend/desktop/package.json ./frontend/desktop/

RUN pnpm -C frontend install --frozen-lockfile --filter @today/web...

COPY frontend/tsconfig.base.json ./frontend/
COPY frontend/shared ./frontend/shared
COPY frontend/web ./frontend/web

RUN pnpm -C frontend/web build

# Stage 2: Build static todayd binary
FROM golang:1.27-alpine AS server
WORKDIR /src

ARG VERSION=dev
ARG BUILD_ID=dev

COPY go.mod go.sum ./
RUN go mod download

COPY cmd ./cmd
COPY internal ./internal

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath \
    -ldflags="-s -w -X today/internal/server.BuildVersion=${VERSION} -X today/internal/server.BuildID=${BUILD_ID}" \
    -o /out/todayd ./cmd/todayd

# Stage 3: Minimal non-root runtime image
FROM alpine:3.22

RUN apk add --no-cache ca-certificates tzdata wget \
    && addgroup -S -g 10001 today \
    && adduser -S -D -H -u 10001 -G today -h /data today \
    && mkdir -p /data /srv/web \
    && chown -R today:today /data

COPY --from=server /out/todayd /usr/local/bin/todayd
COPY --from=web /src/frontend/web/dist /srv/web

ENV TZ=Asia/Shanghai \
    TODAY_DOCKER=1 \
    TODAY_ADDR=0.0.0.0:18680 \
    TODAY_DB=/data/today.db \
    TODAY_DATA_DIR=/data \
    TODAY_TZ=Asia/Shanghai \
    TODAY_WEB_DIST=/srv/web

VOLUME ["/data"]
EXPOSE 18680

USER today

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD sh -c 'wget -qO- "http://127.0.0.1:${TODAY_ADDR##*:}/healthz" >/dev/null || exit 1'

ENTRYPOINT ["/usr/local/bin/todayd"]
CMD ["serve"]
