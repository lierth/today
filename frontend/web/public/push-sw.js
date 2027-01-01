/*
 * Today Web Push Service Worker handlers.
 * Prepended synchronously at byte 0 of dist/sw.js during build so iOS WebKit
 * registers push and notificationclick immediately on cold wake.
 */
(function () {
  var PENDING_CACHE = 'today-pending-nav-v1';
  var PENDING_KEY = '/__today_pending_nav__';
  var NAV_TTL_MS = 15000;

  function hasBadChars(raw) {
    if (typeof raw !== 'string') return true;
    if (raw.indexOf('\\') !== -1) return true;
    for (var i = 0; i < raw.length; i++) {
      var code = raw.charCodeAt(i);
      if (code <= 31 || code === 127) return true;
    }
    return false;
  }

  function safeRedirectUrl(raw) {
    if (!raw || hasBadChars(raw)) return '/';
    var trimmed = raw.trim();
    if (!trimmed || hasBadChars(trimmed)) return '/';
    try {
      var parsed = new URL(trimmed, self.location.origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '/';
      if (parsed.origin !== self.location.origin) return '/';
      return parsed.pathname + parsed.search + parsed.hash;
    } catch (_err) {
      return '/';
    }
  }

  function shortHash(input) {
    var h = 2166136261;
    for (var i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function cleanBody(title, body) {
    if (!body) return '';
    var lines = String(body)
      .split(/\r?\n/)
      .map(function (l) {
        return l.trim();
      })
      .filter(function (l) {
        if (!l) return false;
        if (title && l === title.trim()) return false;
        if (/^https?:\/\/\S+$/i.test(l)) return false;
        return true;
      });
    return lines.join('\n');
  }

  self.addEventListener('push', function (event) {
    var payload = {};
    if (event.data) {
      try {
        payload = event.data.json() || {};
      } catch (_err) {
        payload = { body: event.data.text() };
      }
    }
    var title = String(payload.title || 'Today');
    var targetPath = safeRedirectUrl(payload.url || '/');
    var scope = String(payload.scope || 'reminder').replace(/[^a-z0-9_-]/gi, '') || 'reminder';
    var tag = payload.tag ? String(payload.tag) : scope + '-' + shortHash(targetPath);
    var body = cleanBody(title, payload.body || '');

    var tasks = [
      self.registration.showNotification(title, {
        body: body,
        icon: '/pwa-192.png',
        badge: '/favicon-light.png',
        tag: tag,
        data: {
          url: targetPath,
          ts: Date.now(),
        },
      }),
    ];
    if (
      typeof payload.badge === 'number' &&
      self.navigator &&
      typeof self.navigator.setAppBadge === 'function'
    ) {
      var badgePromise =
        payload.badge > 0
          ? self.navigator.setAppBadge(payload.badge)
          : self.navigator.clearAppBadge();
      if (badgePromise && typeof badgePromise.catch === 'function') {
        tasks.push(badgePromise.catch(function () {}));
      }
    }
    event.waitUntil(Promise.all(tasks));
  });

  self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var data = event.notification.data || {};
    var targetPath = safeRedirectUrl(data.url || '/');
    var fullUrl = new URL(targetPath, self.location.origin).href;
    var ts = Date.now();

    event.waitUntil(
      (async function () {
        // 1. Persist pending navigation in Cache Storage for cold/hot handoff.
        try {
          var cache = await caches.open(PENDING_CACHE);
          await cache.put(
            PENDING_KEY,
            new Response(JSON.stringify({ url: targetPath, ts: ts }), {
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        } catch (_err) {
          // ignore cache write failure
        }

        // 2. Notify via BroadcastChannel when supported.
        try {
          if (typeof BroadcastChannel === 'function') {
            var bc = new BroadcastChannel('today-nav');
            bc.postMessage({ type: 'today:navigate', url: targetPath, ts: ts });
            bc.close();
          }
        } catch (_err) {
          // ignore BroadcastChannel failure
        }

        // 3. Hot focus existing window or cold open absolute URL.
        var list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (list.length > 0) {
          var active = list[0];
          for (var i = 0; i < list.length; i++) {
            if (list[i].focused) {
              active = list[i];
              break;
            }
          }
          try {
            await active.focus();
          } catch (_err) {
            // ignore focus failure
          }
          try {
            active.postMessage({ type: 'today:navigate', url: targetPath, ts: ts });
          } catch (_err) {
            // ignore postMessage failure
          }
          // Wait briefly to see if SPA consumed the handoff; otherwise navigate directly.
          await new Promise(function (resolve) {
            setTimeout(resolve, 260);
          });
          try {
            var checkCache = await caches.open(PENDING_CACHE);
            var pendingRes = await checkCache.match(PENDING_KEY);
            if (pendingRes) {
              var pendingData = await pendingRes.json();
              if (
                pendingData &&
                pendingData.ts === ts &&
                Date.now() - pendingData.ts < NAV_TTL_MS &&
                typeof active.navigate === 'function'
              ) {
                await checkCache.delete(PENDING_KEY);
                await active.navigate(fullUrl);
              }
            }
          } catch (_err) {
            // ignore fallback navigate error
          }
          return;
        }

        if (self.clients.openWindow) {
          await self.clients.openWindow(fullUrl);
        }
      })(),
    );
  });
})();
