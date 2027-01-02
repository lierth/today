<div align="center">

<img src="resources/icon.svg" alt="Today" width="80" height="80" />

<h1>Today</h1>

<p><strong>Keep today in plain sight — without picking up your phone.</strong></p>

<p>A lightweight, self-hosted personal day system: 1-second capture from the Mac menu bar · instant sync and Web Push via PWA · a calm 4.2" reflective LCD on your desk.</p>

<p align="center">
  <a href="https://github.com/lierth/today"><img src="https://img.shields.io/badge/version-v1.0.0-1f1d1a?style=flat-square" alt="Version v1.0.0" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2ea043?style=flat-square" alt="MIT License" /></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-SQLite-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go and SQLite" /></a>
  <a href="docs/en/docker.md"><img src="https://img.shields.io/badge/Docker-Self--Hosted-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" /></a>
  <a href="#mac-app-from-source"><img src="https://img.shields.io/badge/macOS-Menu%20Bar-111111?style=flat-square&logo=apple&logoColor=white" alt="macOS Menu Bar" /></a>
  <a href="docs/en/flashing.md"><img src="https://img.shields.io/badge/ESP32--S3-4.2%22%20RLCD-E2532F?style=flat-square&logo=espressif&logoColor=white" alt="ESP32-S3" /></a>
</p>

<p align="center"><a href="README.md">简体中文</a> · English</p>

<br />

<img src="docs/screenshots/desktop-today-dark.png" alt="Today Desktop (Graphite Dark)" width="100%" />

</div>

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-today-light.png" alt="Slate Light Theme" width="100%" /><br />
      <sub>Slate Light Theme</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-timeline-dark.png" alt="Global Elastic Timeline" width="100%" /><br />
      <sub>Global Elastic Timeline</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-subscriptions-dark.png" alt="Subscriptions & Live FX Rates" width="100%" /><br />
      <sub>Subscriptions &amp; Live FX Rates</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-stats-dark.png" alt="Stats & Review Charts" width="100%" /><br />
      <sub>Stats &amp; Review Charts</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile-today-dark.png" alt="Mobile PWA Today" width="240" /><br />
      <sub>Mobile PWA · Today</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile-matrix-dark.png" alt="Mobile PWA Eisenhower Matrix" width="240" /><br />
      <sub>Mobile PWA · Matrix</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile-habits-dark.png" alt="Mobile PWA Habits" width="240" /><br />
      <sub>Mobile PWA · Habits</sub>
    </td>
  </tr>
</table>

## Core Features

| Surface | Highlights |
| --- | --- |
| **Web Workbench & PWA** | Today / Inbox / Upcoming / Calendar (solar terms & statutory holiday adjustments) / Matrix / Habits & timers / Days & 3-year continuous timeline / Stats & history; natural-language entry, floating focus countdown pill, zero-AI Shortcuts/Siri quick capture, mobile swipe gestures & badge sync, Slate/Graphite dual themes (ripple transition), bilingual UI (`中 / EN`), instant offline snapshots, 36 iOS splash images, and Web Push |
| **Mac Menu Bar App** | Retina Horizon Day icon with progress ring, next-up cue & live timer; compact 376px popover, embedded workbench window with unified titlebar, native macOS notification bridge, streamlined 4-tab native settings & instant remote sync; **local-hosted** or **remote backend** dual mode |
| **Self-Hosted Server** | Single Go + SQLite binary / non-root Docker image; multi-user accounts, invite codes & tenant isolation; `/api/v2/bootstrap` hydration + `ETag 304` + in-memory precompressed cache; daily automatic statutory holiday sync; rolling backups, one-click admin web restore & diagnostic logs |
| **ESP32-S3 4.2" RLCD** | 400×300 1-bit always-on reflective display; 7 themes (`desk-split` / `swiss-clock` / `bento-ink` / `timeline` / `life-board` / `zen-paper` / `dense-list`); active focus display, warm marimba/wind-chime synthesized audio (anti-pop & perceptual volume curve), offline check-off sync, hotspot provisioning, pairing code & OTA updates |

## Quick Start

### Docker Compose (Recommended)

```sh
export TODAY_ADMIN_USER="admin"                 # Optional, defaults to admin
export TODAY_PASSWORD="your-strong-password"    # Min 8 chars, applied on first DB creation only
export TODAY_ORIGIN="https://today.example.com" # Optional, enables Web Push and CSRF checks

docker compose up -d --build
```

If `TODAY_PASSWORD` is omitted, a random password is printed once in container logs (`docker compose logs today`). Open `http://127.0.0.1:18680`. See [docs/en/docker.md](docs/en/docker.md) for all variables and HTTPS reverse proxying.

### Mac App (From Source)

Requires Go (see `go.mod`), Node.js 22+, and pnpm (see `frontend/package.json`):

```sh
pnpm -C frontend install --frozen-lockfile
scripts/build-web.sh
go run . --dev
```

### Pair an ESP32-S3 Display

Supports Waveshare **ESP32-S3-RLCD-4.2**. After flashing, hold `KEY` for 3 seconds to open the provisioning hotspot, join 2.4 GHz Wi-Fi, then pair via **Settings → Devices** in the web app or Mac settings. See [docs/en/flashing.md](docs/en/flashing.md).

## Documentation

| Doc | Scope |
| --- | --- |
| [docs/en/docker.md](docs/en/docker.md) | Docker deployment, environment variables, HTTPS proxy, backups & upgrades |
| [docs/en/usage.md](docs/en/usage.md) | Multi-user auth, natural-language entry & shortcuts, habits/days, backup strategy |
| [docs/en/flashing.md](docs/en/flashing.md) | Hardware buttons, 3 flashing paths, mirrors, provisioning & OTA |
| [docs/en/developing.md](docs/en/developing.md) | Local dev setup, directory map, MyGo binding generation & check commands |
| [DESIGN.md](DESIGN.md) | Design tokens, UI primitives, API v2 groups & PWA caching contract |
| [CHANGELOG.md](CHANGELOG.md) | Release notes and version history |

## License

Released under the [MIT License](LICENSE). Third-party license notices live in [resources/THIRD_PARTY_NOTICES.txt](resources/THIRD_PARTY_NOTICES.txt).
