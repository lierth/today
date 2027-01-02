import { ConfirmProvider } from './components/Confirm';
import { ErrorBoundary } from './components/ErrorBoundary';
import { I18nProvider } from './lib/i18n';
import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { App } from './App';
import { Toaster } from './components/ui/sonner';
import { UpdateBanner } from './components/UpdateBanner';
import { Skeleton, TaskListSkeleton } from './components/ui/skeleton';
import { routePages } from './lib/preload';
import { installPreloadErrorRecovery, registerServiceWorker } from './lib/pwa';
import { installOfflineCache } from './lib/offlineCache';
import { prefetchBootstrap } from './lib/bootstrap';
import './index.css';

const {
  TodayPage,
  PlanPage,
  InboxPage,
  HabitsPage,
  DaysPage,
  SearchPage,
  CategoriesPage,
  TagsPage,
  TrashPage,
  SettingsPage,
} = routePages;

installPreloadErrorRecovery();
registerServiceWorker();

const query = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 120_000,
      gcTime: 15 * 60_000,
    },
    mutations: { networkMode: 'always' },
  },
});

installOfflineCache(query);
if (window.location.pathname !== '/login' && window.location.pathname !== '/register') {
  void prefetchBootstrap(query);
}

function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1040px] space-y-5 px-4 py-6 md:px-7 md:py-7 lg:px-10">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-8 w-24 rounded-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Skeleton className="h-[98px] rounded-[14px]" />
        <Skeleton className="h-[98px] rounded-[14px]" />
        <Skeleton className="h-[98px] rounded-[14px]" />
        <Skeleton className="h-[98px] rounded-[14px]" />
      </div>
      <TaskListSkeleton rows={4} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={query}>
        <I18nProvider>
          <ConfirmProvider>
            <BrowserRouter>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route element={<App />}>
                  <Route index element={<TodayPage />} />
                  <Route path="/plan" element={<PlanPage />} />
                  <Route path="/inbox" element={<InboxPage />} />
                  <Route path="/upcoming" element={<PlanPage defaultView="upcoming" />} />
                  <Route path="/calendar" element={<PlanPage defaultView="calendar" />} />
                  <Route path="/matrix" element={<PlanPage defaultView="matrix" />} />
                  <Route path="/habits" element={<HabitsPage />} />
                  <Route path="/days" element={<DaysPage />} />
                  <Route path="/subscriptions" element={<DaysPage initialTab="subscriptions" />} />
                  <Route path="/history" element={<HabitsPage initialTab="review" />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/categories" element={<CategoriesPage />} />
                  <Route path="/tags" element={<TagsPage />} />
                  <Route path="/trash" element={<TrashPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
          <Toaster />
          <UpdateBanner />
          </ConfirmProvider>
        </I18nProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);

function dismissBootSplash() {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (reducedMotion) {
    splash.classList.add('is-hidden');
    splash.remove();
    return;
  }
  let warmBoot = false;
  try {
    warmBoot = window.sessionStorage.getItem('today-boot-seen') === '1';
    if (!warmBoot) window.sessionStorage.setItem('today-boot-seen', '1');
  } catch {
    warmBoot = false;
  }
  const minMs = warmBoot ? 220 : 680;
  const removeMs = warmBoot ? 240 : 360;
  const bootTs = (window as Window & { __TODAY_BOOT_TS__?: number }).__TODAY_BOOT_TS__;
  const elapsed = typeof bootTs === 'number' ? Date.now() - bootTs : 0;
  const waitMs = Math.max(0, minMs - elapsed);
  const hide = () => {
    window.requestAnimationFrame(() => {
      splash.classList.add('is-hidden');
      window.setTimeout(() => splash.remove(), removeMs);
    });
  };
  if (waitMs === 0) {
    hide();
  } else {
    window.setTimeout(hide, waitMs);
  }
}

dismissBootSplash();
