import { createElement, lazy, type ComponentProps, type ComponentType, type FC } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { keys } from './queries';
import { isoDate } from './schedule';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface PreloadableComponent<T extends ComponentType<any>> extends FC<ComponentProps<T>> {
  preload: () => Promise<T>;
  isLoaded: () => boolean;
}

/**
 * Wraps a dynamic import so once preload() resolves, the component renders
 * synchronously and bypasses <Suspense> fallback flicker completely.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createPreloadableLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): PreloadableComponent<T> {
  let Loaded: T | null = null;
  let pending: Promise<T> | null = null;

  const load = (): Promise<T> => {
    if (Loaded) return Promise.resolve(Loaded);
    if (!pending) {
      pending = loader()
        .then((mod) => {
          Loaded = mod.default;
          return mod.default;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
    }
    return pending;
  };

  const LazyComp = lazy(() => load().then((comp) => ({ default: comp })));

  const Preloadable = ((props: ComponentProps<T>) => {
    if (Loaded) {
      return createElement(Loaded, props);
    }
    return createElement(LazyComp, props);
  }) as PreloadableComponent<T>;

  Preloadable.preload = load;
  Preloadable.isLoaded = () => Loaded !== null;
  return Preloadable;
}

export const routePages = {
  TodayPage: createPreloadableLazy(() =>
    import('@/routes/TodayPage').then((m) => ({ default: m.TodayPage })),
  ),
  PlanPage: createPreloadableLazy(() => import('@/routes/PlanPage')),
  InboxPage: createPreloadableLazy(() => import('@/routes/InboxPage')),
  UpcomingPage: createPreloadableLazy(() => import('@/routes/UpcomingPage')),
  CalendarPage: createPreloadableLazy(() => import('@/routes/CalendarPage')),
  MatrixPage: createPreloadableLazy(() => import('@/routes/MatrixPage')),
  HabitsPage: createPreloadableLazy(() => import('@/routes/HabitsPage')),
  DaysPage: createPreloadableLazy(() => import('@/routes/DaysPage')),
  SubscriptionsPage: createPreloadableLazy(() => import('@/routes/SubscriptionsPage')),
  HistoryPage: createPreloadableLazy(() => import('@/routes/HistoryPage')),
  SearchPage: createPreloadableLazy(() => import('@/routes/SearchPage')),
  CategoriesPage: createPreloadableLazy(() => import('@/routes/CategoriesPage')),
  TagsPage: createPreloadableLazy(() => import('@/routes/TagsPage')),
  TrashPage: createPreloadableLazy(() => import('@/routes/TrashPage')),
  SettingsPage: createPreloadableLazy(() => import('@/routes/SettingsPage')),
};

function currentMonthCalendarRange(): { start: string; end: string } {
  const now = new Date();
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 12);
  const lastOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 12);
  const gridStart = new Date(firstOfMonth);
  const diff = (gridStart.getDay() + 6) % 7;
  gridStart.setDate(gridStart.getDate() - diff);
  const totalCells = Math.max(
    35,
    Math.ceil(((lastOfMonth.getTime() - gridStart.getTime()) / 86_400_000 + 1) / 7) * 7,
  );
  const gridEnd = new Date(gridStart);
  gridEnd.setDate(gridEnd.getDate() + totalCells - 1);
  return { start: isoDate(gridStart), end: isoDate(gridEnd) };
}

function normalizePath(path: string): string {
  const clean = path.split('?')[0]?.split('#')[0] ?? '/';
  if (!clean || clean === '') return '/';
  return clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function shouldSkipBackgroundPreload(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (navigator.onLine === false) return true;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (conn?.saveData) return true;
  if (conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return true;
  return false;
}

const ROUTE_CHUNK_LOADERS: Record<string, () => Promise<unknown>> = {
  '/': () => routePages.TodayPage.preload(),
  '/plan': () => routePages.PlanPage.preload(),
  '/inbox': () => routePages.InboxPage.preload(),
  '/upcoming': () => routePages.UpcomingPage.preload(),
  '/calendar': () => routePages.CalendarPage.preload(),
  '/matrix': () => routePages.MatrixPage.preload(),
  '/history': () => routePages.HistoryPage.preload(),
  '/search': () => routePages.SearchPage.preload(),
  '/categories': () => routePages.CategoriesPage.preload(),
  '/tags': () => routePages.TagsPage.preload(),
  '/habits': () => routePages.HabitsPage.preload(),
  '/days': () => routePages.DaysPage.preload(),
  '/subscriptions': () => routePages.SubscriptionsPage.preload(),
  '/trash': () => routePages.TrashPage.preload(),
  '/settings': () => routePages.SettingsPage.preload(),
};

function prefetchRouteData(pathname: string, queryClient: QueryClient) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  switch (pathname) {
    case '/':
      void queryClient.prefetchQuery({ queryKey: keys.today, queryFn: api.today });
      break;
    case '/plan': {
      const y = new Date().getFullYear();
      const from = `${y}-01-01`;
      const to = `${y}-12-31`;
      void queryClient.prefetchQuery({
        queryKey: keys.timeline(from, to),
        queryFn: () => api.timeline(from, to),
      });
      break;
    }
    case '/matrix':
      void queryClient.prefetchQuery({
        queryKey: keys.matrix(false, ''),
        queryFn: () => api.matrix({ includeDone: false, categoryId: undefined }),
      });
      break;
    case '/calendar': {
      const { start, end } = currentMonthCalendarRange();
      void queryClient.prefetchQuery({
        queryKey: keys.calendar(start, end),
        queryFn: () => api.calendar(start, end),
      });
      break;
    }
    case '/inbox':
      void queryClient.prefetchQuery({ queryKey: keys.inbox, queryFn: api.inbox });
      break;
    case '/upcoming':
      void queryClient.prefetchQuery({ queryKey: keys.upcoming, queryFn: () => api.upcoming() });
      break;
    case '/history':
      void queryClient.prefetchQuery({ queryKey: keys.history, queryFn: () => api.history() });
      void queryClient.prefetchQuery({
        queryKey: keys.stats('week', ''),
        queryFn: () => api.stats('week'),
      });
      break;
    case '/trash':
      void queryClient.prefetchQuery({ queryKey: keys.trash, queryFn: api.trash });
      break;
    case '/search':
      void queryClient.prefetchQuery({ queryKey: keys.categories, queryFn: api.categories });
      void queryClient.prefetchQuery({ queryKey: keys.tags, queryFn: api.tags });
      break;
    case '/categories':
      void queryClient.prefetchQuery({ queryKey: keys.categories, queryFn: api.categories });
      break;
    case '/tags':
      void queryClient.prefetchQuery({ queryKey: keys.tags, queryFn: api.tags });
      break;
    case '/habits':
      void queryClient.prefetchQuery({ queryKey: keys.habits, queryFn: () => api.habits(false) });
      break;
    case '/days':
      void queryClient.prefetchQuery({ queryKey: keys.days, queryFn: api.days });
      break;
    case '/subscriptions':
      void queryClient.prefetchQuery({
        queryKey: keys.subscriptions,
        queryFn: api.subscriptions,
      });
      break;
    case '/settings':
      void queryClient.prefetchQuery({ queryKey: keys.settings, queryFn: () => api.settings() });
      void queryClient.prefetchQuery({ queryKey: keys.devices, queryFn: () => api.devices() });
      break;
    default:
      break;
  }
}

/**
 * Intent-based route preloader for hover/touchStart on nav links.
 * Loads the route chunk and prefetches its initial query data with matching queryKeys.
 */
export function preloadRoute(path: string, queryClient?: QueryClient): void {
  const pathname = normalizePath(path);
  const loader = ROUTE_CHUNK_LOADERS[pathname];
  if (loader) {
    void loader().catch(() => {
      // Ignore transient network errors during speculative preload.
    });
  }
  if (queryClient) {
    prefetchRouteData(pathname, queryClient);
  }
}

const MORE_SHEET_GRID_ROUTES = [
  '/categories',
  '/tags',
  '/trash',
  '/settings',
] as const;

const MORE_SHEET_ROUTES = [...MORE_SHEET_GRID_ROUTES, '/search', '/inbox'] as const;

/**
 * Preloads JS chunks and initial query data for all routes inside the mobile "More" sheet.
 * Triggered on strong user intent (pressing/opening More), so it only skips when offline.
 * Respects React Query staleTime so repeated opens do not refetch fresh entries.
 */
export function preloadMoreSheetRoutes(queryClient?: QueryClient): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  for (const route of MORE_SHEET_ROUTES) {
    const loader = ROUTE_CHUNK_LOADERS[route];
    if (loader) {
      void loader().catch(() => {
        // Ignore transient network errors during speculative preload.
      });
    }
  }
  if (queryClient) {
    for (const route of MORE_SHEET_GRID_ROUTES) {
      prefetchRouteData(route, queryClient);
    }
  }
}

const IDLE_PRIORITY_ROUTES = ['/', '/plan', '/habits', '/days', '/settings'] as const;
const IDLE_SECONDARY_CHUNK_ROUTES = [
  '/inbox',
  '/categories',
  '/tags',
  '/trash',
  '/search',
] as const;
const IDLE_STAGGER_MS = 160;

let sessionPreloadStarted = false;

export function resetIdlePreloadForTest() {
  sessionPreloadStarted = false;
}

/**
 * Prewarms primary routes and their initial queries once per session during browser idle time.
 * Call only after authentication succeeds to avoid 401 noise.
 */
export function scheduleIdlePreload(
  queryClient: QueryClient,
  currentPath: string,
): () => void {
  if (sessionPreloadStarted || shouldSkipBackgroundPreload()) {
    return () => {};
  }
  sessionPreloadStarted = true;

  const active = normalizePath(currentPath);
  const queue = IDLE_PRIORITY_ROUTES.filter((route) => route !== active);
  let cancelled = false;
  const timers: number[] = [];
  let idleId: number | null = null;

  const runQueue = () => {
    queue.forEach((route, idx) => {
      const id = window.setTimeout(() => {
        if (cancelled || shouldSkipBackgroundPreload()) return;
        preloadRoute(route, queryClient);
      }, idx * IDLE_STAGGER_MS);
      timers.push(id);
    });
    // Warm remaining secondary route JS chunks only (no API storm).
    IDLE_SECONDARY_CHUNK_ROUTES.forEach((route, idx) => {
      if (route === active) return;
      const id = window.setTimeout(
        () => {
          if (cancelled || shouldSkipBackgroundPreload()) return;
          const loader = ROUTE_CHUNK_LOADERS[route];
          if (loader) {
            void loader().catch(() => {});
          }
        },
        (queue.length + idx) * IDLE_STAGGER_MS,
      );
      timers.push(id);
    });
  };

  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    idleId = window.requestIdleCallback(runQueue, { timeout: 1500 });
  } else if (typeof window !== 'undefined') {
    timers.push(window.setTimeout(runQueue, 200));
  }

  return () => {
    cancelled = true;
    timers.forEach((id) => window.clearTimeout(id));
    if (
      idleId !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelIdleCallback === 'function'
    ) {
      window.cancelIdleCallback(idleId);
    }
  };
}
