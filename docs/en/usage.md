# Usage Guide

[简体中文](../usage.md) · English

Today v1.0.0 ships a Web Workbench (with PWA), a Mac menu bar app, and an ESP32-S3 reflective display backed by the same data.

## Sign-In & Multi-User

- **Mac local mode**: First-launch onboarding creates the admin account (default `admin`, password min 8 chars). **Full Schedule** and **Settings** open the local web app without re-entering credentials.
- **Docker / remote web**: Sign in with an admin account or an invite-registered member account. Passwords are stored strictly as hashes.
- **Account & reset**: Update your display name, password, or sign out of all devices under **Settings → Backup & Security**. The sidebar account menu signs out only the current device. Admins can issue temporary password resets, or reset from the server CLI:

```sh
go run ./cmd/todayd passwd --db "$HOME/.today/today.db"
```

- **Roles**: Admins manage users, invite codes, shared weather keys, server backups, and diagnostic logs. Members have isolated tasks, habits, days, trash, and personal JSON export.

## Web Settings & Display

Web **Settings** covers the full configuration: **Appearance & General** (light/dark/system, language, timezone, auto carry-over, trash retention), **Weather Sources**, **Devices & Display Themes** (add/pair/rename boards, rotate tokens, 7 themes: `desk-split` / `swiss-clock` / `bento-ink` / `timeline` / `life-board` / `zen-paper` / `dense-list`, & sound), **Web Push & App Badge Mode** (`Today only` or `Today + Inbox`), **Shortcuts / Siri Quick Capture** (revocable Bearer token; zero-AI local natural-language capture directly into Inbox), **Users & Invites** (admin), and **Backup & Security** (personal export, rolling server backups, admin one-click backup restore with automatic pre-restore safety snapshot, diagnostic log viewer/download).

- **Calendar & 3-Year Timeline**: Month/week views display solar terms, statutory holiday `Off/Work` badges, and the next-holiday countdown strip; **Days** includes a continuous 3-year timeline ruler across last / current / next year with scroll focus motion and tactile detents.
- **Focus Timer**: Start a 25-minute countdown or stopwatch from any open task's context menu or drawer; the floating pill syncs with the e-ink board and offers one-click completion when finished.

The Mac desktop app is streamlined to 4 host-only settings tabs (**General** / **Devices** / **Network** / **About**); business settings live in the web workbench (also embedded inside the Mac app window).

## Natural-Language Entry & Shortcuts

- Examples: `Tomorrow 15:00 Review #work`, `Next Wed 2pm Dentist`, `Yesterday 20:00 Note` (Chinese natural-language dates and times are supported as well). Manual pickers override parsed hints. Press `Shift+Enter` to add inline notes, or paste multiple lines to auto-split up to 30 tasks.
- **Shortcuts**:

| Key | Action |
| --- | --- |
| `N` | New task |
| `⌘K` / `Ctrl+K` / `/` | Command palette & global search |
| `[` | Collapse / expand desktop sidebar (to 76px icon rail) |
| `?` | Keyboard shortcuts & syntax help |
| `↑` `↓` / `Space` / `1–4` | Navigate list, toggle done, set priority |

- **Mobile gestures**: Swipe right to complete, swipe left to defer/delete, long-press 450ms or tap `…` for the quick action sheet.

## Habits, Live Timers & Days

- **Habits**: Count-based and positive-timer subprojects with one-tap check-in on Today and habit chips in the Mac menu bar popover. Active timers appear in the Mac menu bar and popover; clicking **Finish** commits the elapsed duration automatically.
- **Days & Bucket List**: Countdowns, anniversaries (weekly/monthly/yearly repeat), and undated wishes. Pinned items and countdowns within 7 days appear on Today, Calendar, and the Mac popover.

## Backups & Logs

- **Docker / Server**: Database lives at `/data/today.db` with daily rolling backups in `/data/backups` (view, trigger, or download full archive in **Settings → Backup & Security**). Rotating diagnostic logs write to `/data/logs` and self-prune by retention days and size cap.
- **Mac local mode**: Data lives under `~/.today/`; optional iCloud sync mirrors backups to `iCloud Drive / Today / backups` (managed in Mac **Settings → Data**).
- **Personal data**: Any user can export their own JSON snapshot from **Settings → Backup & Security**.

## Pairing a Display

1. After flashing, hold `KEY` for 3 seconds to open the provisioning hotspot, join it, and enter your 2.4 GHz Wi-Fi credentials (plus server URL and device token for remote deployments).
2. For LAN discovery, open Mac **Settings → Devices**, refresh nearby boards, and enter the pairing code shown on screen. For web/Docker deployments, click **Settings → Devices → Add Device** to generate the server URL, device ID, and token.
3. The display renders open task titles only (all-day first, then by start time), with the weather line formatted as `City·Condition·Wind·Temp Range`.
