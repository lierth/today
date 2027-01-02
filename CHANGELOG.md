# Changelog

All notable changes to this project are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2027-01-02

### Added

#### Web & PWA Workbench
- Unified 4-space navigation across Today, Plan (Upcoming, Calendar, Eisenhower Matrix, Subscriptions), Growth (Habits & Milestones), and Global Timeline, plus Inbox, Search, Trash, and History views.
- Subscription renewal workbench with 36 built-in monochrome icons, flexible renewal payment history, archiving, on-demand FX rates popover, and multi-currency normalization synced across Today, Calendar, Timeline, and push/Mac/e-ink reminders.
- Habit tracking with subprojects, batch check-ins, live duration timers, one-tap daily toggle, recurring task skip-once UX, and stats/review dashboard (`/api/v2/stats`).
- Countdown and milestone views with countup reset, recurring cycle completion/history logs, and a seamless 3-year continuous elastic timeline ruler (`useAlmanac(year, '3y')` + `/api/v2/timeline`) featuring a 31-slot dynamic tick scroll wave, short-branch anti-clutter connectors, solar terms, statutory holiday `off/work` badges, next-holiday countdown strip, and sidebar live counts (`/api/v2/counts`).
- Viewport-fitted desktop/iPad 2×2 Eisenhower Matrix with per-quadrant scroll, mobile 2×2 Four Quadrants switcher layout, compact mobile More sheet, and unified icon optical stroke tiers across workspace controls.
- Floating Focus Timer pill (`FocusPill`) synced across web and board (25-minute countdown & stopwatch), plus zero-AI Shortcuts/Siri Quick Capture API settings with revocable one-time Bearer tokens.
- Slate (light) and Graphite (dark) dual themes with 1050ms circular ripple transition, Horizon Day brand identity, dynamic `/manifest.webmanifest` (shortcuts + share target), Web Push notifications with configurable app badge mode (`today` / `today_inbox`) and background badge sync, instant PWA update detection (`X-Today-Build` + floating prompt), and 36 iOS launch splash images covering 18 portrait sizes.
- Native mobile interactions: swipe-to-complete/tomorrow/delete rows (reserving 0–32px left edge), left-edge swipe-back on subpages, collapsible mobile week/month calendar, scroll-fused frosted top bar, global safe-area clearances, restrained day-clear celebration, and 1.8s `NetworkFirst` navigation fallback.
- Single-roundtrip `/api/v2/bootstrap` loader, gzip middleware, immutable asset precompression, lazy-loaded English i18n, and weak ETag `304` revalidation.

#### macOS Menu-Bar App
- Native mygo menu-bar panel (fixed `376px` width) supporting both local-hosted and remote server modes with first-launch onboarding, remote-mode updater guard, and local file-backed token storage (`0600`).
- Composite Retina `72x36` monochrome template tray icon retaining the Horizon Day mark across all three modes (`icon`, `progress` ring, `next` smart item & active timer indicator) with native SF Pro tabular numerals.
- Embedded macOS workbench window with unified `TitleBarHiddenInset` drag bar, native macOS notification bridge (`window.__TODAY_MAC_NOTIFY__`) with subscription renewal alerts, and 2×2 Four Quadrants switcher in the tray panel.
- Streamlined 4-tab host settings (`general`, `devices`, `network`, `about`), instant remote data sync, Today panel integration for reminders/habits/timers/countdowns, and remote LAN board pairing bridge.

#### Self-Hosted Backend & Multi-User
- Isolated multi-user SQLite storage (per-user DB and media, schema v15), invite-code registration, admin user/invite management, per-user `token_version` logout-all, and strict device ownership isolation.
- WAL concurrent read-only pool (`readDB()`), composite covering indexes, `PRAGMA optimize`, write-invalidated settings/auth/almanac/FX caches, and in-memory precompressed static asset cache.
- Automatic daily statutory holiday sync, scheduled dual-source live FX rate sync (`er-api` primary, `frankfurter` fallback, `0600` atomic disk cache, 1-year ECB average fallback), global timeline API (`/api/v2/timeline`), subscription & milestone history APIs, zero-AI `/api/v2/capture` endpoint with hashed revocable tokens, and `/api/v2/focus` cross-device session API.
- Multi-user rolling backups, admin `.tar.gz` full export and one-click web restore (auto safety snapshot before restore), per-user JSON export, configurable trash retention (`trash_keep_days`), and `/healthz` DB probe.
- Bounded daily-rotating diagnostic logs (`{DataDir}/logs/`, 10 MB per file, 50 MB total cap, configurable retention), panic recovery, redacted high-SNR request logs, and admin log viewer/download endpoints.

#### ESP32-S3 4.2" RLCD Firmware
- 400x300 1-bit e-ink frame renderer with 7 themes (`desk-split`, `swiss-clock`, `bento-ink`, `timeline`, `life-board`, `zen-paper`, `dense-list`), active focus title display, header weather, upcoming countdowns, and daily habit progress.
- Warm marimba, celesta, and wind-chime physically synthesized chimes with PA anti-pop gating and perceptual logarithmic volume curve.
- Relaxed HTTP/HTTPS remote server pairing from both captive portal and Mac LAN bridge, per-tenant night schedule/alarms/sound policy, ETag `304` frame polling, offline check-off sync, and OTA firmware updates.
