import { api } from './api';

declare const __APP_BUILD_ID__: string;

export const CLIENT_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';

const PRELOAD_RELOAD_KEY = 'today-preload-reload-ts';
const PENDING_CACHE = 'today-pending-nav-v1';
const PENDING_KEY = '/__today_pending_nav__';
const NAV_TTL_MS = 15_000;

let lastConsumedTs = 0;
let latestDetectedBuild: string | null = null;
const serverBuildListeners = new Set<(buildId: string) => void>();

/**
 * Records a newer server build ID from any API response header or /api/version
 * and synchronously notifies all subscribers.
 */
export function reportServerBuild(rawBuildId: string | null | undefined): boolean {
  if (!CLIENT_BUILD_ID || CLIENT_BUILD_ID === 'dev') return false;
  const serverId = typeof rawBuildId === 'string' ? rawBuildId.trim() : '';
  if (!serverId || serverId === 'dev' || serverId === CLIENT_BUILD_ID) return false;
  latestDetectedBuild = serverId;
  for (const listener of serverBuildListeners) {
    listener(serverId);
  }
  return true;
}

/**
 * Subscribes to detected newer server builds. Invokes immediately if one has
 * already been reported, and returns an unsubscribe callback.
 */
export function subscribeServerBuild(listener: (buildId: string) => void): () => void {
  serverBuildListeners.add(listener);
  if (latestDetectedBuild) {
    listener(latestDetectedBuild);
  }
  return () => {
    serverBuildListeners.delete(listener);
  };
}

/**
 * Rejects backslashes and control characters; only allows same-origin http/https.
 */
export function safeSameOriginPath(raw: string): string {
  if (!raw || typeof raw !== 'string') return '/';
  if (raw.includes('\\')) return '/';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 31 || code === 127) return '/';
  }
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '/';
    if (parsed.origin !== window.location.origin) return '/';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // SW registration can fail on plain HTTP dev hosts; ignore silently.
    });
  };
  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

export function installPreloadErrorRecovery() {
  if (typeof window === 'undefined') return;
  window.addEventListener('vite:preloadError', (event) => {
    const now = Date.now();
    try {
      const prev = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || '0');
      if (now - prev < 15_000) return;
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now));
    } catch {
      // ignore storage failure
    }
    event.preventDefault();
    window.location.reload();
  });
}

/**
 * Compensates for WebKit Bug 237961 / 254868 where iOS standalone PWAs lift
 * fixed `bottom: 0` anchors by ~env(safe-area-inset-top) after reload or resume.
 */
export function syncStandaloneBottomFix(kbOpen: boolean): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!isIosStandalonePwa() || kbOpen) {
    root.style.setProperty('--bottom-fix', '0px');
    return;
  }

  const isPortrait = window.innerWidth <= window.innerHeight;
  const screenW = isPortrait
    ? Math.min(window.screen.width, window.screen.height)
    : Math.max(window.screen.width, window.screen.height);
  const screenH = isPortrait
    ? Math.max(window.screen.height, window.screen.width)
    : Math.min(window.screen.height, window.screen.width);

  // Skip compensation in iPad Split View / Stage Manager non-fullscreen windows.
  if (Math.abs(window.innerWidth - screenW) > 2) {
    root.style.setProperty('--bottom-fix', '0px');
    return;
  }

  const active = document.activeElement;
  if (
    isEditableElement(active) ||
    (active instanceof HTMLElement && active.tagName === 'SELECT')
  ) {
    return;
  }

  const vv = window.visualViewport;
  if (vv && (vv.scale > 1.05 || Math.abs(vv.height - window.innerHeight) >= 8)) {
    return;
  }

  let gap = 0;
  if (window.innerWidth < 768) {
    const nav = document.querySelector<HTMLElement>('.mobile-bottom-bar');
    if (nav) {
      const navStyle = window.getComputedStyle(nav);
      const rect = nav.getBoundingClientRect();
      if (navStyle.display !== 'none' && rect.height > 0) {
        const curFix = parseFloat(root.style.getPropertyValue('--bottom-fix')) || 0;
        const naturalBottom = rect.bottom - curFix;
        gap = Math.round(screenH - naturalBottom);
      } else {
        gap = Math.round(screenH - window.innerHeight);
      }
    } else {
      gap = Math.round(screenH - window.innerHeight);
    }
  } else {
    gap = Math.round(screenH - window.innerHeight);
  }
  const nextFix = gap > 2 && gap <= 96 ? gap : 0;
  root.style.setProperty('--bottom-fix', `${nextFix}px`);
}

export function flushBottomNavAnchor(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const root = document.documentElement;
  const nav = document.querySelector<HTMLElement>('.mobile-bottom-bar');
  if (nav) {
    const navStyle = window.getComputedStyle(nav);
    const rect = nav.getBoundingClientRect();
    if (navStyle.display !== 'none' && rect.height > 0) {
      const prev = nav.style.transform;
      nav.style.transform = 'translateZ(0.1px)';
      void nav.offsetHeight;
      nav.style.transform = prev;
    }
  }
  syncStandaloneBottomFix(root.dataset['kb'] === 'open');
}

function isIosTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
  'hidden',
  'image',
]);

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement) || el.hasAttribute('data-haptic')) return false;
  if (el.tagName === 'INPUT') {
    return !NON_TEXT_INPUT_TYPES.has((el as HTMLInputElement).type.toLowerCase());
  }
  return el.tagName === 'TEXTAREA' || el.isContentEditable;
}

/**
 * Tracks mobile virtual keyboard opening via visualViewport so bottom chrome
 * hides cleanly instead of riding behind the keyboard, keeps iOS standalone
 * bottom fixed anchors flush with the screen edge, and corrects WebKit phantom
 * viewport upward scrolling when focusing inputs on regular pages or inside Dialogs.
 */
export function installKeyboardViewportSync() {
  if (typeof window === 'undefined') return () => {};
  const root = document.documentElement;
  const vv = window.visualViewport;
  const timers = new Set<number>();
  let blurTimer: number | null = null;
  let wasKbOpen = false;

  const scheduleFlush = (delayMs: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      flushBottomNavAnchor();
    }, delayMs);
    timers.add(id);
  };

  const correctPhantomViewportScroll = () => {
    if (!isIosTouchDevice() || !vv || vv.scale > 1.05) return false;
    const heightGap = window.innerHeight - vv.height;
    if (heightGap > 130) return false;

    const hasOpenDialog = Boolean(document.querySelector('[data-slot="dialog-content"]'));
    if (hasOpenDialog) {
      if (vv.offsetTop > 2 || window.scrollY > 2) {
        window.scrollTo(0, 0);
        root.style.setProperty('--today-vvt', '0px');
        return true;
      }
      return false;
    }

    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (vv.offsetTop > 2 || window.scrollY > maxScrollY + 2) {
      const targetY = Math.min(Math.max(0, Math.round(window.scrollY)), maxScrollY);
      if (targetY > 0 && Math.round(window.scrollY) === targetY) {
        window.scrollTo(window.scrollX, targetY - 1);
        window.scrollTo(window.scrollX, targetY);
      } else {
        window.scrollTo(window.scrollX, targetY);
      }
      root.style.setProperty('--today-vvt', '0px');
      return true;
    }
    return false;
  };

  const schedulePhantomScrollRecalibrate = () => {
    if (!isIosTouchDevice()) return;
    for (const delayMs of [60, 180, 360]) {
      const id = window.setTimeout(() => {
        timers.delete(id);
        correctPhantomViewportScroll();
      }, delayMs);
      timers.add(id);
    }
  };

  const sync = () => {
    if (blurTimer !== null) {
      window.clearTimeout(blurTimer);
      blurTimer = null;
    }
    const heightGap = vv ? window.innerHeight - vv.height : 0;
    if (vv) {
      root.style.setProperty('--today-vvh', `${Math.round(vv.height)}px`);
      if (correctPhantomViewportScroll()) {
        // Already reset --today-vvt to 0px and scrolled back to valid bounds.
      } else {
        root.style.setProperty('--today-vvt', `${Math.round(vv.offsetTop)}px`);
      }
    }
    const mobile = window.innerWidth < 768;
    const focusedEditable = isEditableElement(document.activeElement);
    const open = mobile && (focusedEditable || heightGap > 130);
    if (open) {
      root.dataset['kb'] = 'open';
    } else {
      delete root.dataset['kb'];
    }
    syncStandaloneBottomFix(open);
    if (wasKbOpen && !open) {
      scheduleFlush(80);
      scheduleFlush(280);
    }
    wasKbOpen = open;
  };
  const onFocusIn = (e: FocusEvent) => {
    sync();
    if (isIosTouchDevice() && isEditableElement(e.target)) {
      schedulePhantomScrollRecalibrate();
    }
  };
  const onFocusOut = () => {
    if (blurTimer !== null) window.clearTimeout(blurTimer);
    blurTimer = window.setTimeout(sync, 60);
    if (isIosTouchDevice()) {
      schedulePhantomScrollRecalibrate();
    }
  };
  const onOrientationChange = () => scheduleFlush(120);
  const onWake = () => {
    scheduleFlush(80);
    if (isIosTouchDevice()) {
      schedulePhantomScrollRecalibrate();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      scheduleFlush(80);
      if (isIosTouchDevice()) {
        schedulePhantomScrollRecalibrate();
      }
    }
  };

  sync();
  scheduleFlush(80);
  scheduleFlush(300);

  vv?.addEventListener('resize', sync);
  vv?.addEventListener('scroll', sync);
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', onOrientationChange);
  window.addEventListener('pageshow', onWake);
  window.addEventListener('focus', onWake);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focusin', onFocusIn);
  window.addEventListener('focusout', onFocusOut);
  return () => {
    if (blurTimer !== null) window.clearTimeout(blurTimer);
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
    vv?.removeEventListener('resize', sync);
    vv?.removeEventListener('scroll', sync);
    window.removeEventListener('resize', sync);
    window.removeEventListener('orientationchange', onOrientationChange);
    window.removeEventListener('pageshow', onWake);
    window.removeEventListener('focus', onWake);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focusin', onFocusIn);
    window.removeEventListener('focusout', onFocusOut);
    delete root.dataset['kb'];
    root.style.setProperty('--bottom-fix', '0px');
    root.style.removeProperty('--today-vvh');
    root.style.removeProperty('--today-vvt');
  };
}

/**
 * Consumes pending push notification navigation persisted by push-sw.js across
 * cold and hot launches.
 */
export function installPushNavHandoff(onNavigate: (path: string) => void) {
  if (typeof window === 'undefined') return () => {};

  const handlePayload = (url?: string, ts?: number) => {
    if (!url) return;
    if (ts && ts <= lastConsumedTs) return;
    if (ts && Date.now() - ts > NAV_TTL_MS) return;
    if (ts) lastConsumedTs = ts;
    onNavigate(safeSameOriginPath(url));
  };

  const consumeCache = async () => {
    if (!('caches' in window)) return;
    try {
      const cache = await caches.open(PENDING_CACHE);
      const res = await cache.match(PENDING_KEY);
      if (!res) return;
      const data = (await res.json()) as { url?: string; ts?: number };
      await cache.delete(PENDING_KEY);
      handlePayload(data.url, data.ts);
    } catch {
      // ignore cache errors
    }
  };

  const onSwMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; url?: string; ts?: number } | undefined;
    if (data?.type === 'today:navigate') {
      void consumeCache();
      handlePayload(data.url, data.ts);
    }
  };

  let bc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel === 'function') {
    bc = new BroadcastChannel('today-nav');
    bc.addEventListener('message', onSwMessage);
  }

  navigator.serviceWorker?.addEventListener('message', onSwMessage);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void consumeCache();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pageshow', consumeCache);
  window.addEventListener('focus', consumeCache);

  // Cold-start retries for iOS WebKit inert window timing
  const timers = [0, 250, 750].map((ms) => window.setTimeout(() => void consumeCache(), ms));

  return () => {
    timers.forEach((t) => window.clearTimeout(t));
    bc?.removeEventListener('message', onSwMessage);
    bc?.close();
    navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('pageshow', consumeCache);
    window.removeEventListener('focus', consumeCache);
  };
}

/**
 * Checks /api/version with no-store and triggers callback when a newer build exists.
 */
export async function checkServerVersion(): Promise<string | null> {
  if (!CLIENT_BUILD_ID || CLIENT_BUILD_ID === 'dev') return null;
  try {
    const res = await api.version();
    const serverId = typeof res?.build_id === 'string' ? res.build_id.trim() : '';
    if (reportServerBuild(serverId)) {
      return serverId;
    }
  } catch {
    // offline or backend version endpoint not yet live
  }
  return null;
}

export async function clearLegacyCachesAndReload() {
  try {
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith('workbox-precache') || n.startsWith('today-nav-'))
          .map((n) => caches.delete(n)),
      );
    }
  } catch {
    // ignore
  }
  window.location.reload();
}

export function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iP(ad|hone|od)/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const standaloneDisplay =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return nav.standalone === true || standaloneDisplay;
}

function isInsideHorizontalScroller(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    const overflowX = window.getComputedStyle(node).overflowX;
    if (
      (overflowX === 'auto' || overflowX === 'scroll') &&
      node.scrollWidth > node.clientWidth + 1
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function installIosStandaloneEdgeGuard(): () => void {
  if (typeof document === 'undefined' || !isIosStandalonePwa()) return () => {};
  // Always mount on cold start and check history.length dynamically so later pushes are also guarded.
  const onTouchStart = (e: TouchEvent) => {
    if (window.history.length <= 1) return;
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (!touch || touch.clientX > 20) return;
    if (isInsideHorizontalScroller(e.target)) return;
    const target = e.target instanceof Element ? e.target : null;
    if (
      target?.closest(
        'button, a, input, textarea, select, label, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"]',
      )
    ) {
      return;
    }
    e.preventDefault();
  };
  document.addEventListener('touchstart', onTouchStart, { passive: false });
  return () => {
    document.removeEventListener('touchstart', onTouchStart);
  };
}

interface BadgeNavigator {
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
}

export function clearAppBadge(): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as unknown as BadgeNavigator;
  if (typeof nav.clearAppBadge !== 'function') return;
  try {
    void Promise.resolve(nav.clearAppBadge()).catch(() => {});
  } catch {
    // Ignore unsupported badge clear errors.
  }
}

export function syncAppBadge(count: number): void {
  if (typeof navigator === 'undefined') return;
  const normalized = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (normalized === 0) {
    clearAppBadge();
    return;
  }
  const nav = navigator as unknown as BadgeNavigator;
  if (typeof nav.setAppBadge !== 'function') return;
  try {
    void Promise.resolve(nav.setAppBadge(normalized)).catch(() => {});
  } catch {
    // Ignore unsupported badge API errors.
  }
}
