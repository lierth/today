# Deploying Today with Docker

[简体中文](../docker.md) · English

The standalone `todayd serve` server builds as a multi-stage container running as non-root (`today:10001`), with `tzdata`, `ca-certificates`, and a `/healthz` health check built in.

## Quick Start

```sh
export TODAY_ADMIN_USER="admin"                 # Optional, defaults to admin
export TODAY_PASSWORD="your-strong-password"    # Min 8 chars, applied on first DB creation only
export TODAY_ORIGIN="https://today.example.com" # Optional, enables Web Push and CSRF checks

docker compose up -d --build
```

If `TODAY_PASSWORD` is unset, a random password is printed once in container logs on first boot:

```sh
docker compose logs today
docker compose ps
curl http://127.0.0.1:18680/healthz
```

## Environment Variables

Precedence: **CLI flags > environment variables > `/data/config.json` > defaults**.

| Variable | Default | Description |
| --- | --- | --- |
| `TODAY_ADDR` | `0.0.0.0:18680` | Listen address and port |
| `TODAY_DB` | `/data/today.db` | SQLite database path |
| `TODAY_DATA_DIR` | `/data` | Data root (config, backups, logs, firmware) |
| `TODAY_ADMIN_USER` | `admin` | Admin username created on first DB initialization |
| `TODAY_PASSWORD` | empty | Initial login password (min 8 chars; ignored if users exist) |
| `TODAY_TZ` | `Asia/Shanghai` | Default timezone (used only when `timezone` is unset) |
| `TODAY_ORIGIN` | empty | Public HTTPS origin (Web Push VAPID, invite links, CSRF checks) |
| `TODAY_WEB_DIST` | `/srv/web` | Static web bundle directory |
| `TODAY_LOG_KEEP_DAYS` | `7` | Diagnostic log retention days (`1–90`; auto-pruned at `10MB`/file, `50MB` total) |

## HTTPS Reverse Proxy

Installing the PWA, registering the Service Worker, and subscribing to Web Push all require HTTPS (or `localhost`). Terminate TLS in front of the container with Caddy or Nginx and set a matching `TODAY_ORIGIN`.

## Backups & Upgrades

All persistent state resides in the mounted `/data` volume (`today.db`, `backups/`, `config.json`, `firmware/`, `logs/`):

```sh
# Backup
cp -a ./data ./data-backup-$(date +%Y%m%d)

# Upgrade (local build)
git pull && docker compose up -d --build

# Upgrade (prebuilt image)
docker compose pull && docker compose up -d
```
