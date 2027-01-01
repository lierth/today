import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function todayPwaPlugin(): Plugin {
  const rootDir = fileURLToPath(new URL('.', import.meta.url));
  return {
    name: 'today-pwa-sw',
    apply: 'build',
    closeBundle() {
      const distDir = path.join(rootDir, 'dist');
      const pushSwPath = path.join(rootDir, 'public', 'push-sw.js');
      const pushSw = fs.existsSync(pushSwPath) ? fs.readFileSync(pushSwPath, 'utf8') : '';

      // Minimal precache: stable icons + push-sw.js only (NO index.html, NO manifest, NO hashed JS chunks).
      const precacheAssets = [
        '/push-sw.js',
        '/favicon.svg',
        '/favicon.ico',
        '/favicon-light.png',
        '/favicon-dark.png',
        '/apple-touch-icon.png',
        '/pwa-192.png',
        '/pwa-512.png',
        '/pwa-maskable-512.png',
      ];

      const swBody = `${pushSw}
/* build_id: ${BUILD_ID} */
var PRECACHE_NAME = 'today-icons-${BUILD_ID}';
var ASSETS_CACHE = 'today-assets-${BUILD_ID}';
var NAV_CACHE = 'today-nav-v1';
var PRECACHE_URLS = ${JSON.stringify(precacheAssets)};

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(PRECACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE_URLS).catch(function () {});
    }),
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) {
            return (
              (k.indexOf('today-icons-') === 0 && k !== PRECACHE_NAME) ||
              (k.indexOf('today-assets-') === 0 && k !== ASSETS_CACHE) ||
              k.indexOf('workbox-precache') === 0
            );
          })
          .map(function (k) {
            return caches.delete(k);
          }),
      );
    }).then(function () {
      return self.clients.claim();
    }),
  );
});

// NetworkFirst navigation (navigateFallback: null), 1.8s timeout before cache fallback.
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') === 0 || url.pathname === '/manifest.webmanifest' || url.pathname === '/sw.js' || url.pathname === '/push-sw.js') {
    return;
  }

  // CacheFirst for content-hashed immutable bundle assets.
  if (url.pathname.indexOf('/assets/') === 0) {
    event.respondWith(
      caches.open(ASSETS_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) return cached;
          return fetch(req).then(function (res) {
            if (res && res.ok) {
              cache.put(req, res.clone());
            }
            return res;
          });
        });
      }),
    );
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      new Promise(function (resolve) {
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          caches.open(NAV_CACHE).then(function (cache) {
            cache.match(req).then(function (cached) {
              if (!settled && cached) {
                settled = true;
                resolve(cached);
              }
            });
          });
        }, 1800);

        fetch(req, { cache: 'no-store' })
          .then(function (res) {
            clearTimeout(timer);
            if (res && res.ok) {
              var clone = res.clone();
              caches.open(NAV_CACHE).then(function (cache) {
                cache.put(req, clone).catch(function () {});
              });
            }
            if (!settled) {
              settled = true;
              resolve(res);
            }
          })
          .catch(function () {
            clearTimeout(timer);
            caches.open(NAV_CACHE).then(function (cache) {
              cache.match(req).then(function (cached) {
                if (!settled) {
                  settled = true;
                  resolve(cached || Response.error());
                }
              });
            });
          });
      }),
    );
    return;
  }

  if (PRECACHE_URLS.indexOf(url.pathname) !== -1) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        return cached || fetch(req);
      }),
    );
  }
});
`;

      fs.writeFileSync(path.join(distDir, 'sw.js'), swBody, 'utf8');

      // Double-check manifest has no theme_color or orientation lock
      const manifestPath = path.join(distDir, 'manifest.webmanifest');
      if (fs.existsSync(manifestPath)) {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
        delete m['theme_color'];
        delete m['orientation'];
        fs.writeFileSync(manifestPath, JSON.stringify(m, null, 2), 'utf8');
      }

      // Emit build-id.txt (plain text, exact BUILD_ID) and version.json.
      fs.writeFileSync(path.join(distDir, 'build-id.txt'), BUILD_ID, 'utf8');
      fs.writeFileSync(
        path.join(distDir, 'version.json'),
        JSON.stringify({ version: '1.0.0', build_id: BUILD_ID }),
        'utf8',
      );
    },
  };
}

const API_TARGET =
  process.env.TODAY_API_URL || `http://127.0.0.1:${process.env.TODAY_PORT || '18680'}`;

export default defineConfig({
  base: '/',
  define: {
    __APP_BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [react(), tailwindcss(), todayPwaPlugin()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
            return 'react';
          }
          if (id.includes('node_modules/react-router')) return 'router';
          if (id.includes('node_modules/@tanstack/react-query')) return 'query';
          if (id.includes('node_modules/@radix-ui/')) return 'radix';
          if (id.includes('node_modules/lucide-react')) return 'icons-vendor';
          if (id.includes('node_modules/sonner')) return 'sonner';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': API_TARGET,
      '/login': API_TARGET,
      '/logout': API_TARGET,
      '/manifest.webmanifest': API_TARGET,
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
  },
});
