# Developing Today

[简体中文](../developing.md) · English

Run commands from the repository root unless noted otherwise. Releases are built locally via `scripts/release.sh <version>` (producing macOS and firmware artifacts), then published by pushing the `v<version>` tag and uploading to GitHub Releases (no GitHub Actions CI is configured). See [AGENTS.md](../../AGENTS.md) for engineering invariants.

## Requirements

- Go: version specified in `go.mod`
- Frontend: Node.js 22+ and pnpm (see `packageManager` in `frontend/package.json`)
- Firmware: PlatformIO Core (platforms and dependencies pinned in `firmware/platformio.ini`)

## Local Development

```sh
pnpm -C frontend install --frozen-lockfile
scripts/build-web.sh
go run . --dev
```

`scripts/build-web.sh` builds both React (Web) and Svelte (Desktop) and copies the web bundle into `internal/server/webapp/build` for Go embedding.

- **Native desktop hot reload** (do not also run `dev:desktop`):

```sh
go tool mygo dev
```

- **Web & API only** (isolated dev DB; stop any process already bound to `18680`):

```sh
go run ./cmd/todayd serve --db /tmp/today-dev.db --addr 127.0.0.1:18680 --dev
pnpm -C frontend dev:web
```

After changing Go host bindings, run `go tool mygo generate` to regenerate `frontend/desktop/src/mygo.ts`. Never hand-edit generated files.

## Directory Map

| Path | Responsibility |
| --- | --- |
| `internal/store` | SQLite schema, recurrence, multi-user isolation, habits, days & idempotency |
| `internal/server` | Business services, session/device auth, API v2, frame endpoints & Web Push |
| `internal/frame` | TBF binary format, ordering, 7 display themes & 1-bit rendering |
| `internal/host` | MyGo menu bar, window bindings, local/remote dual mode & updates |
| `internal/backup` | Rolling SQLite backups, retention policy & restore |
| `internal/app` | Shared config, version info & rotating diagnostic logger |
| `frontend/web` | React web workbench and PWA |
| `frontend/desktop` | Svelte menu-bar popover, onboarding & settings window |
| `frontend/shared` | Shared types, Slate/Graphite tokens, ripple transition & brand geometry |
| `firmware/src` | ESP32-S3 frame fetch, provisioning, pairing, rendering, buttons & OTA |

## Verification Commands

```sh
go test ./...
pnpm -C frontend/shared check
pnpm -C frontend/web check && pnpm -C frontend/web lint && pnpm -C frontend/web test
pnpm -C frontend/desktop check && pnpm -C frontend/desktop test
```
