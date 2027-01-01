import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const { runThemeRippleMock, setSettingMock, prefsMock, runtimeState } = vi.hoisted(() => ({
  runThemeRippleMock: vi.fn((apply: () => void, _origin?: unknown) => apply()),
  setSettingMock: vi.fn().mockResolvedValue(undefined),
  prefsMock: vi.fn(),
  runtimeState: { isMyGo: false },
}));

vi.mock('@today/shared/ripple', () => ({
  runThemeRipple: runThemeRippleMock,
}));

vi.mock('../mygo', () => ({
  Panel: {
    setSetting: setSettingMock,
    prefs: prefsMock,
  },
}));

vi.mock('mygo-runtime', () => ({
  isMyGo: () => runtimeState.isMyGo,
  onPreferences: () => () => {},
  preferences: () => ({ reduceTransparency: false }),
}));

describe('desktop theme system transition & ripple', () => {
  let darkMatches = false;
  let listeners: Array<() => void> = [];

  beforeEach(() => {
    vi.resetModules();
    runThemeRippleMock.mockClear();
    setSettingMock.mockClear();
    prefsMock.mockReset();
    runtimeState.isMyGo = false;
    darkMatches = false;
    listeners = [];
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        get matches() {
          return query.includes('prefers-color-scheme: dark') ? darkMatches : false;
        },
        media: query,
        addEventListener: (_ev: string, fn: () => void) => {
          listeners.push(fn);
        },
        removeEventListener: (_ev: string, fn: () => void) => {
          listeners = listeners.filter((l) => l !== fn);
        },
      }),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('triggers runThemeRipple with pending click origin when darkQuery changes asynchronously after switching light -> system', async () => {
    const mod = await import('./theme');
    const stop = mod.startTheme('light');
    try {
      expect(get(mod.isDark)).toBe(false);
      await mod.setTheme('system', { x: 120, y: 40 });
      expect(runThemeRippleMock).not.toHaveBeenCalled();

      // OS restores dark appearance asynchronously after ThemeSystem is applied natively.
      darkMatches = true;
      for (const fn of [...listeners]) fn();

      expect(runThemeRippleMock).toHaveBeenCalledOnce();
      expect(runThemeRippleMock.mock.calls[0]?.[1]).toEqual({ x: 120, y: 40 });
      expect(get(mod.isDark)).toBe(true);
      expect(get(mod.uiStyle)).toBe('graphite');
    } finally {
      stop();
    }
  });

  it('ignores darkQuery change events while in explicit dark or light mode', async () => {
    const mod = await import('./theme');
    const stop = mod.startTheme('dark');
    try {
      expect(get(mod.isDark)).toBe(true);
      runThemeRippleMock.mockClear();

      darkMatches = false;
      for (const fn of [...listeners]) fn();

      expect(runThemeRippleMock).not.toHaveBeenCalled();
      expect(get(mod.isDark)).toBe(true);
      expect(get(mod.uiStyle)).toBe('graphite');
    } finally {
      stop();
    }
  });

  it('does not let an in-flight stale loadPrefs response revert a concurrent setTheme change', async () => {
    runtimeState.isMyGo = true;
    darkMatches = true;
    let resolvePrefs!: (value: {
      theme: string;
      ui_style: string;
      color_blind: boolean;
      quick_mode: string;
    }) => void;
    prefsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePrefs = resolve;
        }),
    );

    const mod = await import('./theme');
    const stop = mod.startTheme('system');
    try {
      expect(get(mod.isDark)).toBe(true);
      const pendingLoad = mod.loadPrefs();

      await mod.setTheme('light', { x: 80, y: 30 });
      expect(get(mod.theme)).toBe('light');
      expect(get(mod.isDark)).toBe(false);
      expect(runThemeRippleMock).toHaveBeenCalledOnce();

      // Stale prefs arrive after the user clicked light.
      resolvePrefs({
        theme: 'system',
        ui_style: 'graphite',
        color_blind: true,
        quick_mode: 'inbox',
      });
      await pendingLoad;

      expect(get(mod.theme)).toBe('light');
      expect(get(mod.isDark)).toBe(false);
      expect(get(mod.uiStyle)).toBe('slate');
      expect(get(mod.colorBlind)).toBe(true);
      expect(runThemeRippleMock).toHaveBeenCalledOnce();
    } finally {
      stop();
    }
  });
});
