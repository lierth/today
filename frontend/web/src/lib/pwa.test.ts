import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import {
  CLIENT_BUILD_ID,
  checkServerVersion,
  clearAppBadge,
  installIosStandaloneEdgeGuard,
  installKeyboardViewportSync,
  isIosStandalonePwa,
  reportServerBuild,
  safeSameOriginPath,
  subscribeServerBuild,
  syncAppBadge,
  syncStandaloneBottomFix,
} from './pwa';
import { extractLocalHints } from './useParsedTitle';

describe('safeSameOriginPath', () => {
  it('allows normal same-origin paths with query and hash', () => {
    expect(safeSameOriginPath('/matrix')).toBe('/matrix');
    expect(safeSameOriginPath('/?item=abc#top')).toBe('/?item=abc#top');
    expect(safeSameOriginPath('/calendar?date=2026-12-30')).toBe('/calendar?date=2026-12-30');
  });

  it('rejects open redirects, backslashes, control chars, and foreign origins', () => {
    expect(safeSameOriginPath('/\\evil.com')).toBe('/');
    expect(safeSameOriginPath('//evil.com')).toBe('/');
    expect(safeSameOriginPath('/\t/evil.com')).toBe('/');
    expect(safeSameOriginPath('https://evil.com/phish')).toBe('/');
    expect(safeSameOriginPath('javascript:alert(1)')).toBe('/');
    expect(safeSameOriginPath('data:text/html,hi')).toBe('/');
    expect(safeSameOriginPath('')).toBe('/');
  });
});

describe('extractLocalHints', () => {
  it('parses #category and !priority tokens from QuickAdd drafts', () => {
    const res = extractLocalHints('准备周报 #工作 !高');
    expect(res.categoryName).toBe('工作');
    expect(res.priority).toBe(3);
    expect(res.cleanedTitle).toBe('准备周报');
    expect(res.extraTags.map((t) => t.kind)).toEqual(['priority', 'category']);
  });
});

describe('isIosStandalonePwa', () => {
  const origUa = navigator.userAgent;
  const origPlatform = navigator.platform;
  const origTouchPoints = navigator.maxTouchPoints;
  const origStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  const origMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: origUa });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: origPlatform });
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: origTouchPoints,
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: origStandalone });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: origMatchMedia });
  });

  it('returns true for iOS standalone via navigator.standalone or display-mode media query', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    expect(isIosStandalonePwa()).toBe(true);

    Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (q: string) => ({ matches: q === '(display-mode: standalone)' }),
    });
    expect(isIosStandalonePwa()).toBe(true);
  });

  it('returns false for non-standalone iOS or non-iOS browsers', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false }),
    });
    expect(isIosStandalonePwa()).toBe(false);

    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
    });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Linux armv8l' });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    expect(isIosStandalonePwa()).toBe(false);
  });
});

describe('syncStandaloneBottomFix', () => {
  const origUa = navigator.userAgent;
  const origStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  const origInnerWidth = window.innerWidth;
  const origInnerHeight = window.innerHeight;
  const origScreen = window.screen;
  const origVisualViewport = window.visualViewport;

  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.style.removeProperty('--bottom-fix');
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: origUa });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: origStandalone });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    Object.defineProperty(window, 'screen', { configurable: true, value: origScreen });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: origVisualViewport,
    });
  });

  it('sets --bottom-fix to 62px idempotently when iOS standalone lifts bottom nav, and resets when keyboard open or non-standalone', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 402 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 874 });
    Object.defineProperty(window, 'screen', {
      configurable: true,
      value: { width: 402, height: 874 },
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { scale: 1, height: 874 },
    });

    const nav = document.createElement('nav');
    nav.className = 'mobile-bottom-bar';
    document.body.appendChild(nav);

    // Simulate WebKit lifting fixed bottom:0 by 62px (screen.height=874, naturalBottom=812).
    const rectForFix = () => {
      const curFix = parseFloat(document.documentElement.style.getPropertyValue('--bottom-fix')) || 0;
      const bottom = 812 + curFix;
      return {
        top: bottom - 70,
        bottom,
        left: 0,
        right: 402,
        width: 402,
        height: 70,
        x: 0,
        y: bottom - 70,
        toJSON: () => {},
      } as DOMRect;
    };
    nav.getBoundingClientRect = rectForFix;

    syncStandaloneBottomFix(false);
    expect(document.documentElement.style.getPropertyValue('--bottom-fix')).toBe('62px');

    // Calling again after CSS applies --bottom-fix=62px must remain 62px (not 124px).
    syncStandaloneBottomFix(false);
    expect(document.documentElement.style.getPropertyValue('--bottom-fix')).toBe('62px');

    // Keyboard open resets compensation.
    syncStandaloneBottomFix(true);
    expect(document.documentElement.style.getPropertyValue('--bottom-fix')).toBe('0px');

    // Non-standalone resets compensation.
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
    syncStandaloneBottomFix(false);
    expect(document.documentElement.style.getPropertyValue('--bottom-fix')).toBe('0px');
  });

  it('compensates 24px for fullscreen iPad landscape standalone PWA and resets in Split View', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    Object.defineProperty(window, 'screen', {
      configurable: true,
      value: { width: 834, height: 1210 },
    });

    // Fullscreen iPad Pro 11 landscape: short innerHeight=810 vs screenH=834.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1210 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 810 });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { scale: 1, height: 810 },
    });
    syncStandaloneBottomFix(false);
    expect(document.documentElement.style.getPropertyValue('--bottom-fix')).toBe('24px');

    // iPad Split View (innerWidth=600 < screenW=1210) resets to 0px.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 810 });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { scale: 1, height: 810 },
    });
    syncStandaloneBottomFix(false);
    expect(document.documentElement.style.getPropertyValue('--bottom-fix')).toBe('0px');
  });
});

describe('installKeyboardViewportSync (iPad/iOS dialog phantom scroll guard)', () => {
  const origUa = navigator.userAgent;
  const origPlatform = navigator.platform;
  const origTouchPoints = navigator.maxTouchPoints;
  const origVv = window.visualViewport;
  const origInnerHeight = window.innerHeight;
  const origScrollTo = window.scrollTo;
  const origScrollX = window.scrollX;
  const origScrollY = window.scrollY;
  const origScrollHeight = Object.getOwnPropertyDescriptor(
    document.documentElement,
    'scrollHeight',
  );

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: origUa });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: origPlatform });
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: origTouchPoints,
    });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: origVv });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: origScrollTo });
    Object.defineProperty(window, 'scrollX', { configurable: true, value: origScrollX });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: origScrollY });
    if (origScrollHeight) {
      Object.defineProperty(document.documentElement, 'scrollHeight', origScrollHeight);
    } else {
      delete (document.documentElement as { scrollHeight?: number }).scrollHeight;
    }
    document.querySelectorAll('[data-slot="dialog-content"]').forEach((el) => el.remove());
  });

  it('scrolls back to top and zeroes --today-vvt on phantom iPad dialog scroll, while preserving vars for real keyboard', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 834 });

    const scrollToSpy = vi.fn();
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollToSpy });

    const listeners: Record<string, Array<() => void>> = {};
    const mockVv = {
      height: 780,
      offsetTop: 380,
      scale: 1,
      addEventListener: (name: string, fn: () => void) => {
        (listeners[name] ??= []).push(fn);
      },
      removeEventListener: (name: string, fn: () => void) => {
        listeners[name] = (listeners[name] ?? []).filter((f) => f !== fn);
      },
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: mockVv });

    const dialog = document.createElement('div');
    dialog.setAttribute('data-slot', 'dialog-content');
    document.body.appendChild(dialog);

    const cleanup = installKeyboardViewportSync();

    // heightGap = 54 <= 130 with offsetTop = 380 -> phantom scroll corrected.
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    expect(document.documentElement.style.getPropertyValue('--today-vvt')).toBe('0px');
    expect(document.documentElement.style.getPropertyValue('--today-vvh')).toBe('780px');

    // Real soft keyboard (heightGap = 360 > 130) -> keep both vars so Dialog centers above keyboard.
    scrollToSpy.mockClear();
    mockVv.height = 474;
    mockVv.offsetTop = 24;
    listeners['resize']?.forEach((fn) => fn());

    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue('--today-vvh')).toBe('474px');
    expect(document.documentElement.style.getPropertyValue('--today-vvt')).toBe('24px');

    cleanup();
    expect(document.documentElement.style.getPropertyValue('--today-vvh')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--today-vvt')).toBe('');
  });

  it('corrects phantom offsetTop on regular short iPad pages without a Dialog', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 834 });
    Object.defineProperty(window, 'scrollX', { configurable: true, value: 0 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 834,
    });

    const scrollToSpy = vi.fn();
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollToSpy });

    const mockVv = {
      height: 780,
      offsetTop: 380,
      scale: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: mockVv });

    const cleanup = installKeyboardViewportSync();

    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    expect(document.documentElement.style.getPropertyValue('--today-vvt')).toBe('0px');

    cleanup();
  });

  it('does not interfere with normal scrolling on long pages without a Dialog', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 834 });
    Object.defineProperty(window, 'scrollX', { configurable: true, value: 0 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 300 });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 1600,
    });

    const scrollToSpy = vi.fn();
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollToSpy });

    const mockVv = {
      height: 834,
      offsetTop: 0,
      scale: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: mockVv });

    const cleanup = installKeyboardViewportSync();

    expect(scrollToSpy).not.toHaveBeenCalled();

    cleanup();
  });

  it('does not interfere when a real soft keyboard is open (heightGap > 130)', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 834 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 834,
    });

    const scrollToSpy = vi.fn();
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollToSpy });

    const mockVv = {
      height: 450,
      offsetTop: 200,
      scale: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: mockVv });

    const cleanup = installKeyboardViewportSync();

    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue('--today-vvt')).toBe('200px');

    cleanup();
  });
});

describe('installKeyboardViewportSync non-text input guard', () => {
  const origInnerWidth = window.innerWidth;
  const origInnerHeight = window.innerHeight;
  const origVv = window.visualViewport;

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: origVv });
    delete document.documentElement.dataset['kb'];
    document.body.innerHTML = '';
  });

  it('ignores haptic switch, checkbox, and range inputs while still tracking text inputs', () => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: {
        height: 844,
        offsetTop: 0,
        scale: 1,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });

    const cleanup = installKeyboardViewportSync();

    const hapticSwitch = document.createElement('input');
    hapticSwitch.type = 'checkbox';
    hapticSwitch.setAttribute('switch', '');
    hapticSwitch.setAttribute('data-haptic', '1');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const range = document.createElement('input');
    range.type = 'range';
    const text = document.createElement('input');
    text.type = 'text';
    document.body.append(hapticSwitch, checkbox, range, text);

    for (const el of [hapticSwitch, checkbox, range]) {
      el.focus();
      el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(document.documentElement.dataset['kb']).toBeUndefined();
      el.blur();
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      vi.advanceTimersByTime(60);
    }

    text.focus();
    text.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(document.documentElement.dataset['kb']).toBe('open');

    text.blur();
    text.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    vi.advanceTimersByTime(60);
    expect(document.documentElement.dataset['kb']).toBeUndefined();

    cleanup();
  });
});

describe('App Badging API helpers', () => {
  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  const originalSet = nav.setAppBadge;
  const originalClear = nav.clearAppBadge;

  afterEach(() => {
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: originalSet });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: originalClear });
  });

  it('calls setAppBadge for positive counts and clearAppBadge for zero or clear', () => {
    const setSpy = vi.fn().mockResolvedValue(undefined);
    const clearSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: setSpy });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: clearSpy });

    syncAppBadge(5.8);
    expect(setSpy).toHaveBeenCalledWith(5);

    syncAppBadge(0);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    clearAppBadge();
    expect(clearSpy).toHaveBeenCalledTimes(2);
  });
});

describe('installIosStandaloneEdgeGuard', () => {
  const originalUserAgent = navigator.userAgent;
  const originalStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  const originalHistoryLen = window.history.length;

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUserAgent,
    });
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      value: originalStandalone,
    });
    Object.defineProperty(window.history, 'length', {
      configurable: true,
      value: originalHistoryLen,
    });
  });

  it('blocks left-edge touches up to 20px and allows touches at 21px', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    Object.defineProperty(window.history, 'length', { configurable: true, value: 3 });

    const cleanup = installIosStandaloneEdgeGuard();

    const makeTouchEvent = (clientX: number) => {
      const ev = new Event('touchstart', { bubbles: true, cancelable: true }) as TouchEvent;
      Object.defineProperty(ev, 'touches', { value: [{ clientX }] });
      return ev;
    };

    const at14 = makeTouchEvent(14);
    document.dispatchEvent(at14);
    expect(at14.defaultPrevented).toBe(true);

    const at20 = makeTouchEvent(20);
    document.dispatchEvent(at20);
    expect(at20.defaultPrevented).toBe(true);

    const at21 = makeTouchEvent(21);
    document.dispatchEvent(at21);
    expect(at21.defaultPrevented).toBe(false);

    cleanup();
  });

  it('does not preventDefault on interactive controls along the left edge', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    Object.defineProperty(window.history, 'length', { configurable: true, value: 3 });

    const btn = document.createElement('button');
    document.body.appendChild(btn);

    const cleanup = installIosStandaloneEdgeGuard();
    try {
      const ev = new Event('touchstart', { bubbles: true, cancelable: true }) as TouchEvent;
      Object.defineProperty(ev, 'touches', { value: [{ clientX: 16 }] });
      btn.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    } finally {
      cleanup();
      btn.remove();
    }
  });

  it('guards left-edge touches once history.length grows past 1 after cold start', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    Object.defineProperty(window.history, 'length', { configurable: true, value: 1 });

    const cleanup = installIosStandaloneEdgeGuard();
    const makeTouchEvent = (clientX: number) => {
      const ev = new Event('touchstart', { bubbles: true, cancelable: true }) as TouchEvent;
      Object.defineProperty(ev, 'touches', { value: [{ clientX }] });
      return ev;
    };

    const coldEdge = makeTouchEvent(16);
    document.dispatchEvent(coldEdge);
    expect(coldEdge.defaultPrevented).toBe(false);

    Object.defineProperty(window.history, 'length', { configurable: true, value: 2 });
    const navigatedEdge = makeTouchEvent(16);
    document.dispatchEvent(navigatedEdge);
    expect(navigatedEdge.defaultPrevented).toBe(true);

    cleanup();
  });
});

describe('server build pub/sub', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores empty, dev, and matching builds, notifies subscribers, and replays latest build', () => {
    const listener = vi.fn();
    const unsub = subscribeServerBuild(listener);

    expect(reportServerBuild(null)).toBe(false);
    expect(reportServerBuild('  ')).toBe(false);
    expect(reportServerBuild('dev')).toBe(false);
    expect(reportServerBuild(CLIENT_BUILD_ID)).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    expect(reportServerBuild('  build-alpha  ')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith('build-alpha');

    // Late subscriber receives latest detected build synchronously.
    const lateListener = vi.fn();
    const unsubLate = subscribeServerBuild(lateListener);
    expect(lateListener).toHaveBeenCalledWith('build-alpha');

    unsub();
    expect(reportServerBuild('build-beta')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(lateListener).toHaveBeenLastCalledWith('build-beta');

    unsubLate();
  });

  it('propagates newer build IDs from checkServerVersion and X-Today-Build API headers', async () => {
    const seen: string[] = [];
    const unsub = subscribeServerBuild((id) => seen.push(id));

    vi.spyOn(api, 'version').mockResolvedValueOnce({
      version: '1.0.0',
      build_id: 'build-from-version',
    });
    await expect(checkServerVersion()).resolves.toBe('build-from-version');
    expect(seen).toContain('build-from-version');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 304,
        headers: { 'X-Today-Build': 'build-from-header' },
      }),
    );
    await expect(api.version()).rejects.toThrow();
    expect(seen).toContain('build-from-header');

    unsub();
  });
});
