# AGENTS.md

## Generated Files (never hand-edit)
- Brand assets (`resources/*.svg|png|ico`, `internal/host/assets/tray*.png`, `frontend/web/public/`, `internal/server/webapp/dist/` icons, `frontend/shared/src/brand.ts`): `go run ./resources/gen`.
- `frontend/desktop/src/mygo.ts`: `go tool mygo generate`.
- `internal/server/webapp/build/`: built by `sh scripts/build-web.sh`; track only `.gitkeep`.

## Backend & Firmware Invariants
- Route pure SQLite reads through `readDB()` and isolate multi-user data via `s.tenantFor(r)`.
- Bump the tenant/store revision (`BumpRev`) on every new write path so weak ETag `304` responses never go stale.
- Never log passwords, tokens, cookies, query strings, or request bodies; return concise Chinese API errors without internal prefixes (`store:`, `sql:`).
- Keep the `pioarduino` pin in `firmware/platformio.ini` unchanged during feature work, and define GPIO pins solely in `firmware/include/board.h`.

## PWA & UI Hard Rules
- `/manifest.webmanifest` must be `no-store` and never include `theme_color` or `orientation`.
- `sw.js` must prepend `push-sw.js` synchronously at byte 0, never precache `index.html` or `manifest.webmanifest`, use `NetworkFirst` for navigations and `CacheFirst` for `/assets/*`; missing `/assets/*` or static extensions must return `404 text/plain` with `no-store`.
- Call `Notification.requestPermission()` synchronously before any `await` in the user click handler.
- Maintain only `slate` (light) and `graphite` (dark); never use native `<input type="date|time|datetime-local">`, `<select>`, or `bounce`/`spring` easing; hydrate `offlineCache.ts` with `{ updatedAt: 0 }` so cached snapshots revalidate immediately.

## Comments, Docs & Git
- Write code comments in concise English; keep user-facing docs synced in Chinese and English (`README.md`/`README.en.md`, `docs/`/`docs/en/`).
- Work directly on `main` using English ASCII Conventional Commits, no AI co-author trailers, no temp/process files, and never push or tag without explicit user confirmation.
