import { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPreloadableLazy,
  preloadMoreSheetRoutes,
  preloadRoute,
  resetIdlePreloadForTest,
  routePages,
  scheduleIdlePreload,
  shouldSkipBackgroundPreload,
} from './preload';

vi.mock('./api', () => ({
  api: {
    today: vi.fn(async () => ({ items: [] })),
    matrix: vi.fn(async () => ({ q1: [], q2: [], q3: [], q4: [] })),
    calendar: vi.fn(async () => ({ days: [] })),
    inbox: vi.fn(async () => ({ items: [] })),
    upcoming: vi.fn(async () => ({ days: [] })),
    history: vi.fn(async () => ({ groups: [] })),
    stats: vi.fn(async () => ({})),
    trash: vi.fn(async () => []),
    categories: vi.fn(async () => []),
    tags: vi.fn(async () => []),
    settings: vi.fn(async () => ({ settings: {} })),
    devices: vi.fn(async () => ({ devices: [] })),
  },
}));

describe('createPreloadableLazy', () => {
  it('renders synchronously without Suspense fallback after preload resolves', async () => {
    function ReadyView({ label }: { label: string }) {
      return <div>{label}</div>;
    }

    const Comp = createPreloadableLazy(async () => ({ default: ReadyView }));
    expect(Comp.isLoaded()).toBe(false);

    await Comp.preload();
    expect(Comp.isLoaded()).toBe(true);

    render(
      <Suspense fallback={<div>加载中...</div>}>
        <Comp label="已预热视图" />
      </Suspense>,
    );

    expect(screen.getByText('已预热视图')).toBeTruthy();
    expect(screen.queryByText('加载中...')).toBeNull();
  });

  it('deduplicates concurrent preload calls and recovers after rejection', async () => {
    let calls = 0;
    function OkView() {
      return <div>ok</div>;
    }

    const Comp = createPreloadableLazy(async () => {
      calls += 1;
      if (calls === 1) throw new Error('network down');
      return { default: OkView };
    });

    await expect(Comp.preload()).rejects.toThrow('network down');
    expect(Comp.isLoaded()).toBe(false);

    const [a, b] = await Promise.all([Comp.preload(), Comp.preload()]);
    expect(a).toBe(OkView);
    expect(b).toBe(OkView);
    expect(calls).toBe(2);
    expect(Comp.isLoaded()).toBe(true);
  });
});

describe('preloadRoute & scheduleIdlePreload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetIdlePreloadForTest();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(navigator, 'connection', { configurable: true, value: undefined });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(navigator, 'connection', { configurable: true, value: undefined });
  });

  it('skips background preload when offline or on saveData/2g', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    expect(shouldSkipBackgroundPreload()).toBe(true);

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });
    expect(shouldSkipBackgroundPreload()).toBe(true);

    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { effectiveType: '2g' },
    });
    expect(shouldSkipBackgroundPreload()).toBe(true);

    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { effectiveType: '4g', saveData: false },
    });
    expect(shouldSkipBackgroundPreload()).toBe(false);
  });

  it('prefetches matching queryKey via preloadRoute', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'prefetchQuery');
    preloadRoute('/matrix?foo=1', client);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['matrix', false, ''],
      }),
    );
  });

  it('schedules staggered idle preloads only once per session and excludes current path', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'prefetchQuery');

    const cleanup1 = scheduleIdlePreload(client, '/');
    const cleanup2 = scheduleIdlePreload(client, '/calendar');

    vi.advanceTimersByTime(1000);
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0].queryKey));
    expect(keys).not.toContain(JSON.stringify(['today']));
    expect(spy.mock.calls.some((c) => c[0].queryKey[0] === 'calendar')).toBe(true);
    expect(keys).toContain(JSON.stringify(['habits']));
    expect(keys).toContain(JSON.stringify(['days']));
    expect(keys).toContain(JSON.stringify(['settings']));

    cleanup1();
    cleanup2();
  });

  it('prefetches stats for /history, trash for /trash, and warms More sheet chunks', () => {
    const client = new QueryClient();
    const prefetchSpy = vi.spyOn(client, 'prefetchQuery');
    const historyPreloadSpy = vi.spyOn(routePages.HistoryPage, 'preload');
    const trashPreloadSpy = vi.spyOn(routePages.TrashPage, 'preload');
    const searchPreloadSpy = vi.spyOn(routePages.SearchPage, 'preload');

    preloadRoute('/history', client);
    expect(prefetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['history'] }),
    );
    expect(prefetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['stats', 'week', ''] }),
    );

    preloadRoute('/trash', client);
    expect(prefetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['trash'] }),
    );

    prefetchSpy.mockClear();
    preloadMoreSheetRoutes(client);
    expect(historyPreloadSpy).toHaveBeenCalled();
    expect(trashPreloadSpy).toHaveBeenCalled();
    expect(searchPreloadSpy).toHaveBeenCalled();
    const prefetchedKeys = prefetchSpy.mock.calls.map((c) => JSON.stringify(c[0].queryKey));
    expect(prefetchedKeys).toContain(JSON.stringify(['matrix', false, '']));
    expect(prefetchedKeys).toContain(JSON.stringify(['inbox']));
    expect(prefetchedKeys).toContain(JSON.stringify(['upcoming']));
    expect(prefetchedKeys).toContain(JSON.stringify(['history']));
    expect(prefetchedKeys).toContain(JSON.stringify(['stats', 'week', '']));
    expect(prefetchedKeys).toContain(JSON.stringify(['categories']));
    expect(prefetchedKeys).toContain(JSON.stringify(['tags']));
    expect(prefetchedKeys).toContain(JSON.stringify(['trash']));
    expect(prefetchedKeys).toContain(JSON.stringify(['settings']));
  });
});
