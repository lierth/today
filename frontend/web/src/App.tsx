import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  Flame,
  FolderKanban,
  HelpCircle,
  Inbox,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { ThemeToggleButton } from './components/StylePicker';
import { Hint, TooltipProvider } from './components/Hint';
import { BrandMark } from './components/BrandMark';
import { Collapsible } from './components/ui/collapsible';
const loadCreateItemDialog = () =>
  import('./components/CreateItemDialog').then((m) => ({ default: m.CreateItemDialog }));
const CreateItemDialog = lazy(loadCreateItemDialog);
import { PullToRefresh } from './components/PullToRefresh';
import { FocusPill } from './components/FocusPill';
import { useEdgeBackSwipe } from './lib/useEdgeBackSwipe';
import { preloadMoreSheetRoutes, preloadRoute, scheduleIdlePreload } from './lib/preload';
import { MobileChromeProvider, useMobileChrome } from './lib/mobileChrome';
import { useModalHistory } from './lib/useModalHistory';
import { useIsMobile, useIsXL } from './lib/useIsMobile';
import { useI18n, type MessageKey } from './lib/i18n';
import { useItemDialog } from './lib/itemDialog';
import {
  useAccount,
  useCategories,
  useLogout,
  useSettings,
  useSidebarCounts,
  useTags,
} from './lib/queries';
import { ActiveItemIdContext } from './lib/itemDialog';
import {
  installIosStandaloneEdgeGuard,
  installKeyboardViewportSync,
  installPushNavHandoff,
  syncAppBadge,
} from './lib/pwa';
import { cn } from './lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

const ItemDrawer = lazy(() =>
  import('./components/ItemDrawer').then((m) => ({ default: m.ItemDrawer })),
);
const loadCommandPalette = () =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }));
const CommandPalette = lazy(loadCommandPalette);

const PRIMARY_NAV: Array<{ to: string; labelKey: MessageKey; icon: typeof Sun }> = [
  { to: '/', labelKey: 'nav.today', icon: Sun },
  { to: '/plan', labelKey: 'nav.plan', icon: CalendarDays },
  { to: '/habits', labelKey: 'nav.habits', icon: Flame },
  { to: '/days', labelKey: 'nav.days', icon: Sparkles },
];

const MOBILE_TABS: Array<{ to: string; labelKey: MessageKey; icon: typeof Sun }> = [
  { to: '/', labelKey: 'nav.today', icon: Sun },
  { to: '/plan', labelKey: 'nav.planShort', icon: CalendarDays },
  { to: '/habits', labelKey: 'nav.habitsShort', icon: Flame },
  { to: '/days', labelKey: 'nav.daysShort', icon: Sparkles },
];

const MOBILE_TAB_PATHS = new Set(MOBILE_TABS.map((t) => t.to));

function isSpaceNavActive(to: string, pathname: string): boolean {
  if (to === '/') return pathname === '/';
  if (to === '/plan') {
    return (
      pathname === '/plan' ||
      pathname === '/calendar' ||
      pathname === '/upcoming' ||
      pathname === '/matrix'
    );
  }
  if (to === '/habits') return pathname === '/habits' || pathname === '/history';
  if (to === '/days') return pathname === '/days' || pathname === '/subscriptions';
  return pathname === to;
}

const ROUTE_TITLE_KEYS: Record<string, MessageKey> = {
  '/': 'nav.today',
  '/plan': 'nav.plan',
  '/inbox': 'nav.inbox',
  '/upcoming': 'nav.plan',
  '/calendar': 'nav.plan',
  '/matrix': 'nav.plan',
  '/habits': 'nav.habits',
  '/days': 'nav.days',
  '/subscriptions': 'nav.days',
  '/history': 'nav.habits',
  '/search': 'nav.search',
  '/categories': 'nav.categories',
  '/tags': 'nav.tags',
  '/trash': 'nav.trash',
  '/settings': 'nav.settings',
};

function OfflineBanner() {
  const { t } = useI18n();
  const [offline, setOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );
  useEffect(() => {
    const onOff = () => setOffline(true);
    const onOn = () => setOffline(false);
    window.addEventListener('offline', onOff);
    window.addEventListener('online', onOn);
    return () => {
      window.removeEventListener('offline', onOff);
      window.removeEventListener('online', onOn);
    };
  }, []);
  if (!offline) return null;
  return (
    <div
      role="status"
      className="mb-3 flex items-center gap-2 rounded-[7px] border border-[var(--line-strong)] bg-[var(--warning-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--fg)]"
    >
      <WifiOff className="size-3.5 shrink-0 text-[var(--warning)]" />
      <span>{t('offline.banner')}</span>
    </div>
  );
}

function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { t } = useI18n();
  const rows = [
    { key: '⌘K / Ctrl+K', desc: t('shortcuts.kCmdK') },
    { key: '/', desc: t('shortcuts.kSlash') },
    { key: 'N', desc: t('shortcuts.kN') },
    { key: '[', desc: t('shortcuts.kBracket') },
    { key: '↑ / ↓', desc: t('shortcuts.kArrows') },
    { key: 'Space / Enter', desc: t('shortcuts.kSpaceEnter') },
    { key: '1 / 2 / 3 / 4', desc: t('shortcuts.kPriority') },
    { key: 'T', desc: t('shortcuts.kTomorrow') },
    { key: 'Delete / ⌘⌫', desc: t('shortcuts.kDelete') },
    { key: '?', desc: t('shortcuts.kHelp') },
  ];
  const syntax = [
    { token: t('shortcuts.sDateToken'), desc: t('shortcuts.sDate') },
    { token: t('shortcuts.sCatToken'), desc: t('shortcuts.sCat') },
    { token: t('shortcuts.sPriToken'), desc: t('shortcuts.sPri') },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t('shortcuts.title')}</DialogTitle>
          <DialogDescription>{t('shortcuts.desc')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="section-title">{t('shortcuts.sectionKeys')}</p>
            <ul className="divide-y divide-[var(--line-2)] overflow-clip rounded-[8px] border border-[var(--line)] bg-[var(--card-2)]">
              {rows.map((r) => (
                <li
                  key={r.key}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]"
                >
                  <span className="text-[var(--fg-2)]">{r.desc}</span>
                  <kbd className="rounded-[4px] border border-[var(--line-strong)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--fg)]">
                    {r.key}
                  </kbd>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-1.5">
            <p className="section-title">{t('shortcuts.sectionSyntax')}</p>
            <ul className="divide-y divide-[var(--line-2)] overflow-clip rounded-[8px] border border-[var(--line)] bg-[var(--card-2)]">
              {syntax.map((s) => (
                <li
                  key={s.token}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]"
                >
                  <code className="rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--accent)]">
                    {s.token}
                  </code>
                  <span className="text-[var(--fg-2)]">{s.desc}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function App() {
  return (
    <MobileChromeProvider>
      <AppShell />
    </MobileChromeProvider>
  );
}

function AppShell() {
  const { t } = useI18n();
  const { subpage } = useMobileChrome();
  const hideBottomBar = Boolean(subpage?.hideBottomBar);
  const { itemId, adding, setAdding, closeItem } = useItemDialog();
  const [moreOpen, setMoreOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdMounted, setCmdMounted] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [deepLinkItemId, setDeepLinkItemId] = useState<string | null>(null);
  const [shortcutAdding, setShortcutAdding] = useState(false);
  const [createDraft, setCreateDraft] = useState<
    { title?: string; description?: string } | undefined
  >();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const tabScrollRef = useRef<Record<string, number>>({});
  const prevPathRef = useRef<string>(location.pathname);
  const mobileHeaderRef = useRef<HTMLElement | null>(null);
  const edgeSwipeRef = useRef<HTMLElement | null>(null);
  const categories = useCategories();
  const tags = useTags();
  const settings = useSettings();
  const account = useAccount();
  const sidebarCounts = useSidebarCounts(true);
  const counts = sidebarCounts.data;
  const isXL = useIsXL();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('today-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('today-sidebar-collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage quota/access errors.
      }
      return next;
    });
  }, []);
  const inboxCount = counts?.inbox ?? 0;
  const inboxBadge = inboxCount > 99 ? '99+' : String(inboxCount);
  const logout = useLogout();

  const closeMore = useCallback(() => setMoreOpen(false), []);
  const { dismiss: dismissMore } = useModalHistory(moreOpen, closeMore, 'more-sheet');

  useEffect(() => {
    if (moreOpen) {
      preloadMoreSheetRoutes(queryClient);
    }
  }, [moreOpen, queryClient]);

  const navigateFromMore = (to: string) => {
    const replacedModalEntry = dismissMore({ skipBack: true });
    navigate(to, { replace: replacedModalEntry });
  };

  const categoryList = categories.data ?? [];
  const tagList = tags.data ?? [];
  const topCategories = useMemo(() => {
    const src = categories.data ?? [];
    const catCounts = counts?.categories;
    return src
      .map((item, idx) => ({ item, idx, count: catCounts?.[item.id] ?? 0 }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.idx - b.idx))
      .slice(0, 4)
      .map((entry) => entry.item);
  }, [categories.data, counts?.categories]);
  const topTags = useMemo(() => {
    const src = tags.data ?? [];
    const tagCounts = counts?.tags;
    return src
      .map((item, idx) => ({ item, idx, count: tagCounts?.[item.id] ?? 0 }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.idx - b.idx))
      .slice(0, 6)
      .map((entry) => entry.item);
  }, [tags.data, counts?.tags]);
  const searchParams = new URLSearchParams(location.search);
  const activeSearchCategory =
    location.pathname === '/search' ? (searchParams.get('category') ?? '') : '';
  const activeSearchTag = location.pathname === '/search' ? (searchParams.get('tag') ?? '') : '';

  const sidebarNavRef = useRef<HTMLElement | null>(null);
  const [navScrollEdge, setNavScrollEdge] = useState({ top: false, bottom: false });

  const updateNavScrollEdge = useCallback(() => {
    const el = sidebarNavRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setNavScrollEdge((prev) =>
      prev.top === top && prev.bottom === bottom ? prev : { top, bottom },
    );
  }, []);

  useEffect(() => {
    const el = sidebarNavRef.current;
    if (!el) return;
    updateNavScrollEdge();

    let lastY = 0;
    const onTouchStart = (e: TouchEvent) => {
      lastY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const curY = e.touches[0]?.clientY ?? lastY;
      const dy = curY - lastY;
      lastY = curY;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (
        maxScroll <= 1 ||
        (dy > 0 && el.scrollTop <= 0) ||
        (dy < 0 && el.scrollTop >= maxScroll - 1)
      ) {
        if (e.cancelable) e.preventDefault();
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => updateNavScrollEdge());
      ro.observe(el);
      Array.from(el.children).forEach((child) => ro?.observe(child));
    }
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      ro?.disconnect();
    };
  }, [
    updateNavScrollEdge,
    sidebarCollapsed,
    categoryList.length,
    tagList.length,
    showAllCats,
    showAllTags,
  ]);

  // Disable browser scroll restoration so per-tab memory stays deterministic.
  useEffect(() => {
    if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
  }, []);

  // Only start idle route preloading after authentication succeeds (zero 401 noise).
  useEffect(() => {
    if (!settings.isSuccess) return;
    return scheduleIdlePreload(queryClient, location.pathname);
  }, [settings.isSuccess, queryClient, location.pathname]);

  // Synchronously align scrollY and mobile header state when switching routes.
  useLayoutEffect(() => {
    const prevPath = prevPathRef.current;
    prevPathRef.current = location.pathname;
    if (!isMobile || prevPath === location.pathname) {
      return;
    }

    const syncHeaderScrolled = (y: number) => {
      const header = mobileHeaderRef.current;
      if (!header) return;
      if (y > 28) {
        header.dataset['scrolled'] = '1';
      } else {
        delete header.dataset['scrolled'];
      }
    };

    const managedPath = document.documentElement.dataset['routeScrollManaged'];
    delete document.documentElement.dataset['routeScrollManaged'];
    if (managedPath === location.pathname) {
      syncHeaderScrolled(window.scrollY);
      return;
    }

    if (!MOBILE_TAB_PATHS.has(location.pathname)) {
      if (window.scrollY !== 0) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      syncHeaderScrolled(0);
      return;
    }

    const targetY = tabScrollRef.current[location.pathname] ?? 0;
    syncHeaderScrolled(targetY);
    if (Math.abs(window.scrollY - targetY) <= 1) {
      return;
    }

    window.scrollTo({ top: targetY, behavior: 'auto' });
    if (Math.abs(window.scrollY - targetY) <= 1) {
      return;
    }

    let cancelled = false;
    const cancelFallback = () => {
      cancelled = true;
    };
    window.addEventListener('touchstart', cancelFallback, { passive: true, once: true });
    window.addEventListener('wheel', cancelFallback, { passive: true, once: true });

    const rafId = window.requestAnimationFrame(() => {
      if (!cancelled && Math.abs(window.scrollY - targetY) > 1) {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('touchstart', cancelFallback);
      window.removeEventListener('wheel', cancelFallback);
    };
  }, [isMobile, location.pathname]);

  const handleIntentPreload = useCallback(
    (path: string) => {
      preloadRoute(path, queryClient);
    },
    [queryClient],
  );

  const handlePullRefresh = useCallback(
    () => queryClient.refetchQueries({ type: 'active' }),
    [queryClient],
  );

  // F3: keep html[data-color-blind] synced with backend color_blind setting.
  useEffect(() => {
    const raw = settings.data?.settings?.['color_blind'];
    const on = raw === 'true' || raw === '1';
    document.documentElement.dataset.colorBlind = on ? 'true' : 'false';
  }, [settings.data?.settings]);

  // Global command palette shortcuts (⌘K / Ctrl+K / / / today:open-command) without eager cmdk mount.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (itemId || adding || shortcutAdding || e.isComposing) return;
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName));
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setCmdMounted(true);
        setCmdOpen((v) => !v);
      }
    };
    const onOpenEvent = () => {
      setCmdMounted(true);
      setCmdOpen(true);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('today:open-command', onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('today:open-command', onOpenEvent);
    };
  }, [itemId, adding, shortcutAdding]);

  // F19: global keyboard shortcuts (N for new task, ? for help dialog).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (itemId || adding || shortcutAdding || moreOpen) return;
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName));
      if (typing) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setAdding(true);
      } else if (e.key === '?') {
        e.preventDefault();
        setHelpOpen((v) => !v);
      } else if (e.key === '[') {
        e.preventDefault();
        toggleSidebarCollapsed();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [itemId, adding, shortcutAdding, moreOpen, setAdding, toggleSidebarCollapsed]);

  useEdgeBackSwipe(edgeSwipeRef, isMobile && Boolean(subpage), subpage?.onBack);

  // Mobile header scroll-linked frosted fusion without per-frame React state updates.
  useEffect(() => {
    if (!isMobile) {
      delete mobileHeaderRef.current?.dataset['scrolled'];
      return;
    }
    let rafId = 0;
    const syncHeader = () => {
      rafId = 0;
      const header = mobileHeaderRef.current;
      if (!header) return;
      if (window.scrollY > 28) {
        header.dataset['scrolled'] = '1';
      } else {
        delete header.dataset['scrolled'];
      }
    };
    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(syncHeader);
    };
    syncHeader();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [isMobile]);

  const badgeMode = settings.data?.settings?.['badge_mode'];
  // Sync App Badging API according to badge_mode ('today' default or 'today_inbox').
  useEffect(() => {
    if (typeof counts?.today !== 'number') return;
    const total =
      badgeMode === 'today_inbox'
        ? counts.today + (counts.inbox ?? 0)
        : counts.today;
    syncAppBadge(total);
  }, [counts?.today, counts?.inbox, badgeMode]);

  // Parse ?item=, ?new=1, and Web Share target parameters, then clean URL bar.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const hit = params.get('item');
    const wantNew = params.get('new') === '1';
    const shareTitle = params.get('share_title')?.trim() ?? '';
    const shareText = params.get('share_text')?.trim() ?? '';
    const rawShareUrl = params.get('share_url')?.trim() ?? '';
    let changed = false;

    if (hit) {
      setDeepLinkItemId(hit);
      params.delete('item');
      changed = true;
    }

    if (params.has('new')) {
      params.delete('new');
      changed = true;
      if (wantNew) {
        setCreateDraft(undefined);
        setShortcutAdding(true);
      }
    }

    if (params.has('share_title') || params.has('share_text') || params.has('share_url')) {
      params.delete('share_title');
      params.delete('share_text');
      params.delete('share_url');
      changed = true;

      let safeUrl = '';
      if (rawShareUrl) {
        try {
          const parsed = new URL(rawShareUrl);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            safeUrl = parsed.toString();
          }
        } catch {
          // Ignore invalid shared URLs.
        }
      }

      const lines = shareText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const title = shareTitle || lines[0] || safeUrl || t('nav.sharedTaskFallback');
      const descParts: string[] = [];
      if (shareTitle && shareText) {
        descParts.push(shareText);
      } else if (!shareTitle && lines.length > 1) {
        descParts.push(lines.slice(1).join('\n'));
      }
      if (safeUrl && !descParts.some((p) => p.includes(safeUrl)) && title !== safeUrl) {
        descParts.push(safeUrl);
      }
      setCreateDraft({ title, description: descParts.join('\n\n') });
      setShortcutAdding(true);
    }

    if (!changed) return;
    const qs = params.toString();
    const cleaned = `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`;
    navigate(cleaned, { replace: true });
  }, [location.pathname, location.search, location.hash, navigate]);

  useEffect(() => installKeyboardViewportSync(), []);
  useEffect(() => installIosStandaloneEdgeGuard(), []);
  useEffect(
    () =>
      installPushNavHandoff((path) => {
        try {
          const parsed = new URL(path, window.location.origin);
          const pushItem = parsed.searchParams.get('item');
          if (pushItem) {
            setDeepLinkItemId(pushItem);
            parsed.searchParams.delete('item');
          }
          const qs = parsed.searchParams.toString();
          navigate(`${parsed.pathname}${qs ? `?${qs}` : ''}${parsed.hash}`, { replace: true });
        } catch {
          navigate(path);
        }
      }),
    [navigate],
  );

  const activeDrawerId = itemId || deepLinkItemId;
  const mobileTitleKey = ROUTE_TITLE_KEYS[location.pathname];
  const mobileTitle = mobileTitleKey ? t(mobileTitleKey) : 'Today';
  const handleCloseDrawer = (nextId?: string) => {
    if (nextId) {
      setDeepLinkItemId(nextId);
      return;
    }
    setDeepLinkItemId(null);
    if (itemId) closeItem();
  };

  const mobileBottomChrome = (
    <>
      {/* Mobile (<768px) Circular Thumb-zone Floating New Task Button */}
      {location.pathname !== '/settings' &&
        location.pathname !== '/trash' &&
        location.pathname !== '/habits' &&
        location.pathname !== '/days' &&
        location.pathname !== '/subscriptions' &&
        location.pathname !== '/history' && (
          <button
            type="button"
            onMouseEnter={() => void loadCreateItemDialog()}
            onTouchStart={() => void loadCreateItemDialog()}
            onClick={() => setAdding(true)}
            aria-label={t('nav.quickAddTaskAria')}
            className="ui-cta mobile-fab md:hidden"
          >
            <Plus className="icon-strong size-6" />
          </button>
        )}

      {/* Mobile (<768px) Compact Fixed Bottom Tab Bar */}
      {!hideBottomBar && (
        <nav
          className="mobile-bottom-bar flex items-center md:hidden"
          aria-label={t('nav.bottomAria')}
        >
              {MOBILE_TABS.map(({ to, labelKey, icon: Icon }) => {
                const active = isSpaceNavActive(to, location.pathname);
                return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? 'page' : undefined}
                  onMouseEnter={() => handleIntentPreload(to)}
                  onTouchStart={() => handleIntentPreload(to)}
                  onClick={(e) => {
                    if (location.pathname === to) {
                      e.preventDefault();
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    if (isMobile && MOBILE_TAB_PATHS.has(location.pathname)) {
                      tabScrollRef.current[location.pathname] = window.scrollY;
                    }
                    navigate(to);
                  }}
                  className={cn('mobile-tab', active && 'active')}
                >
                  <span className="mobile-tab-pill">
                    <Icon className="size-[20px]" />
                  </span>
                  <span>{t(labelKey)}</span>
                </Link>
                );
              })}
          <button
            type="button"
            onMouseEnter={() => preloadMoreSheetRoutes(queryClient)}
            onTouchStart={() => preloadMoreSheetRoutes(queryClient)}
            onClick={() => setMoreOpen(true)}
            className="mobile-tab"
            aria-label={t('nav.moreMenuAria')}
          >
            <span className="mobile-tab-pill">
              <Menu className="size-[20px]" />
            </span>
            <span>{t('common.more')}</span>
          </button>
        </nav>
      )}
    </>
  );

  return (
    <ActiveItemIdContext.Provider value={activeDrawerId || null}>
    <TooltipProvider delayDuration={350}>
      <div className="flex min-h-[calc(var(--app-vh)+var(--bottom-fix,0px))] overflow-x-clip overscroll-x-none bg-[var(--bg)] text-[var(--fg)]">
        {/* PC (>=1024px) & Pad (768-1023px) Left Navigation Rail */}
        <aside
          aria-label={t('nav.sidebarAria')}
          className={cn(
            'app-sidebar hidden shrink-0 flex-col overscroll-none transition-[width] duration-[220ms] ease-[var(--ease-out)] motion-reduce:transition-none md:fixed md:top-0 md:left-0 md:z-[var(--z-chrome)] md:flex md:h-[calc(var(--app-vh)+var(--bottom-fix,0px))] md:w-[calc(76px+env(safe-area-inset-left))] md:overflow-hidden md:pt-[var(--desktop-top-offset)] md:pb-[env(safe-area-inset-bottom)] md:pl-[env(safe-area-inset-left)]',
            !sidebarCollapsed && 'lg:w-[calc(232px+env(safe-area-inset-left))]',
          )}
        >
          <div aria-hidden="true" className="mac-titlebar-drag absolute inset-x-0 top-0" />
          <div
            className={cn(
              'flex px-3 pt-4 pb-3 [@media(max-height:500px)]:pt-2 [@media(max-height:500px)]:pb-1.5',
              sidebarCollapsed
                ? 'flex-col items-center justify-center gap-2'
                : 'items-center justify-center lg:justify-between lg:px-4',
            )}
          >
            <NavLink
              to="/"
              className="flex items-center gap-2 rounded-[6px] font-bold tracking-[-0.02em] text-[var(--fg)]"
              aria-label={t('nav.homeAria')}
            >
              <BrandMark size={24} />
              <span className={cn('hidden text-[16px]', !sidebarCollapsed && 'lg:inline')}>
                Today
              </span>
            </NavLink>
            {sidebarCollapsed ? (
              <Hint label={t('nav.expandSidebarHint')} side="right">
                <button
                  type="button"
                  aria-label={t('nav.expandSidebar')}
                  onClick={toggleSidebarCollapsed}
                  className="hidden size-7 items-center justify-center rounded-[7px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)] lg:inline-flex"
                >
                  <PanelLeftOpen className="size-4" />
                </button>
              </Hint>
            ) : (
              <Hint label={t('nav.collapseSidebarHint')} side="right">
                <button
                  type="button"
                  aria-label={t('nav.collapseSidebar')}
                  onClick={toggleSidebarCollapsed}
                  className="hidden size-7 items-center justify-center rounded-[7px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)] lg:inline-flex"
                >
                  <PanelLeftClose className="size-4" />
                </button>
              </Hint>
            )}
          </div>

          <div
            className={cn(
              'px-2 pb-3 [@media(max-height:500px)]:pb-1.5',
              !sidebarCollapsed && 'lg:px-3',
            )}
          >
            <Hint label={t('nav.addTaskHint')} side="right">
              <button
                type="button"
                onMouseEnter={() => void loadCreateItemDialog()}
                onTouchStart={() => void loadCreateItemDialog()}
                onClick={() => setAdding(true)}
                className={cn(
                  'ui-cta flex h-9 w-full items-center justify-center gap-1.5 text-[13px]',
                  !sidebarCollapsed && 'lg:justify-start lg:px-3',
                )}
                aria-label={t('nav.addTask')}
              >
                <Plus className="icon-strong size-4 shrink-0" />
                <span className={cn('hidden', !sidebarCollapsed && 'lg:inline')}>
                  {t('nav.addTask')}
                </span>
              </button>
            </Hint>
          </div>

          <nav
            ref={sidebarNavRef}
            onScroll={updateNavScrollEdge}
            data-scroll-top={navScrollEdge.top ? '1' : undefined}
            data-scroll-bottom={navScrollEdge.bottom ? '1' : undefined}
            className={cn(
              'sidebar-nav-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-none border-t px-2 py-1 transition-[border-color] duration-[180ms] [@media(max-height:500px)]:space-y-2 [@media(max-height:500px)]:py-0.5',
              navScrollEdge.top ? 'border-[var(--line-2)]' : 'border-transparent',
              !sidebarCollapsed && 'lg:px-3',
            )}
            aria-label={t('nav.primaryAria')}
          >
            <div className="space-y-0.5">
              {PRIMARY_NAV.map(({ to, labelKey, icon: Icon }) => {
                const label = t(labelKey);
                const count = to === '/' ? (counts?.today ?? 0) : 0;
                const dueSubCount = to === '/days' ? (counts?.subscriptions_due ?? 0) : 0;
                const active = isSpaceNavActive(to, location.pathname);
                const hintLabel =
                  count > 0
                    ? `${label} · ${count}`
                    : dueSubCount > 0
                      ? `${label} · ${dueSubCount}`
                      : label;
                return (
                  <Hint key={to} label={hintLabel} side="right">
                    <Link
                      to={to}
                      aria-current={active ? 'page' : undefined}
                      onMouseEnter={() => handleIntentPreload(to)}
                      onTouchStart={() => handleIntentPreload(to)}
                      onClick={(e) => {
                        if (location.pathname === to) {
                          e.preventDefault();
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                          return;
                        }
                        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                        e.preventDefault();
                        navigate(to);
                      }}
                      className={cn(
                        'rail-link relative justify-center px-1',
                        !sidebarCollapsed && 'lg:justify-start lg:px-2.5',
                      )}
                    >
                      <Icon className="size-[17px] shrink-0" />
                      {(count > 0 || dueSubCount > 0) && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'pointer-events-none absolute top-1.5 right-2 size-1.5 rounded-full',
                            dueSubCount > 0 ? 'bg-[var(--warning)]' : 'bg-[var(--accent)]',
                            !sidebarCollapsed && 'lg:hidden',
                          )}
                        />
                      )}
                      <span
                        className={cn(
                          'sr-only',
                          !sidebarCollapsed && 'lg:not-sr-only lg:flex-1 lg:truncate',
                        )}
                      >
                        {label}
                      </span>
                      {count > 0 && (
                        <span
                          className={cn(
                            'hidden font-mono text-[11px] tabular-nums text-[var(--muted)]',
                            !sidebarCollapsed && 'lg:inline',
                          )}
                        >
                          {count}
                        </span>
                      )}
                      {dueSubCount > 0 && (
                        <span
                          className={cn(
                            'hidden rounded-full bg-[var(--warning-soft)] px-1.5 py-px font-mono text-[10.5px] font-semibold tabular-nums text-[var(--warning)]',
                            !sidebarCollapsed && 'lg:inline',
                          )}
                        >
                          {dueSubCount}
                        </span>
                      )}
                    </Link>
                  </Hint>
                );
              })}
            </div>

            {/* Lists */}
            <div className="space-y-0.5 border-t border-[var(--line-2)] pt-2.5">
              <div
                className={cn(
                  'hidden items-center justify-between px-2.5 pb-1',
                  !sidebarCollapsed && 'lg:flex',
                )}
              >
                <span className="section-title">{t('nav.lists')}</span>
                <NavLink
                  to="/categories"
                  aria-label={t('nav.manageListsAria')}
                  className="rounded-[4px] p-0.5 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                >
                  <Plus className="size-3.5" />
                </NavLink>
              </div>
              <Hint label={t('nav.listsAndCats')} side="right">
                <NavLink
                  to="/categories"
                  className={cn(
                    'rail-link justify-center px-1',
                    !sidebarCollapsed && 'lg:hidden',
                  )}
                  aria-label={t('nav.listsAndCats')}
                >
                  <FolderKanban className="size-[17px] shrink-0" />
                </NavLink>
              </Hint>
              <div className={cn('hidden space-y-0.5', !sidebarCollapsed && 'lg:block')}>
                {categories.isPending && !categories.data ? (
                  <div className="space-y-1.5 px-2.5 py-1" aria-label={t('nav.loadingLists')}>
                    <Skeleton className="h-5 w-3/4 rounded-[5px]" />
                    <Skeleton className="h-5 w-2/3 rounded-[5px]" />
                  </div>
                ) : (
                  categoryList.slice(0, 4).map((c) => {
                    const count = counts?.categories?.[c.id] ?? 0;
                    return (
                      <Link
                        key={c.id}
                        to={`/search?category=${encodeURIComponent(c.id)}`}
                        aria-current={activeSearchCategory === c.id ? 'page' : undefined}
                        className="rail-link justify-start px-2.5 text-[12.5px]"
                      >
                        <span className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]/75" />
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        {count > 0 && (
                          <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                            {count}
                          </span>
                        )}
                      </Link>
                    );
                  })
                )}
                {categoryList.length > 4 && (
                  <>
                    <Collapsible open={showAllCats} contentClassName="space-y-0.5">
                        {categoryList.slice(4).map((c) => {
                          const count = counts?.categories?.[c.id] ?? 0;
                          return (
                            <Link
                              key={c.id}
                              to={`/search?category=${encodeURIComponent(c.id)}`}
                              aria-current={activeSearchCategory === c.id ? 'page' : undefined}
                              className="rail-link justify-start px-2.5 text-[12.5px]"
                            >
                              <span className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]/75" />
                              <span className="min-w-0 flex-1 truncate">{c.name}</span>
                              {count > 0 && (
                                <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                                  {count}
                                </span>
                              )}
                            </Link>
                          );
                        })}
                    </Collapsible>
                    <button
                      type="button"
                      onClick={() => setShowAllCats((v) => !v)}
                      className="flex w-full items-center gap-1 rounded-[5px] px-2.5 py-1 text-[11px] font-medium text-[var(--muted)] transition-colors duration-[200ms] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    >
                      <ChevronDown
                        className={cn(
                          'size-3 transition-transform duration-[260ms] ease-[var(--ease-out)]',
                          showAllCats && 'rotate-180',
                        )}
                      />
                      {showAllCats
                        ? t('common.collapse')
                        : t('common.expandAllCount', { count: categoryList.length })}
                    </button>
                  </>
                )}
                {!categories.isPending && categoryList.length === 0 && (
                  <NavLink
                    to="/categories"
                    className="block px-2.5 py-1 text-[11.5px] text-[var(--muted)] hover:text-[var(--fg)]"
                  >
                    {t('nav.newList')}
                  </NavLink>
                )}
              </div>
            </div>

            {/* Tags */}
            <div className="space-y-0.5 border-t border-[var(--line-2)] pt-2.5">
              <div
                className={cn(
                  'hidden items-center justify-between px-2.5 pb-1',
                  !sidebarCollapsed && 'lg:flex',
                )}
              >
                <span className="section-title">{t('nav.tags')}</span>
                <NavLink
                  to="/tags"
                  aria-label={t('nav.manageTagsAria')}
                  className="rounded-[4px] p-0.5 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                >
                  <Plus className="size-3.5" />
                </NavLink>
              </div>
              <Hint label={t('nav.tags')} side="right">
                <NavLink
                  to="/tags"
                  className={cn(
                    'rail-link justify-center px-1',
                    !sidebarCollapsed && 'lg:hidden',
                  )}
                  aria-label={t('nav.tags')}
                >
                  <Tag className="size-[17px] shrink-0" />
                </NavLink>
              </Hint>
              <div className={cn('hidden space-y-1 px-2', !sidebarCollapsed && 'lg:block')}>
                <div className="flex flex-wrap gap-1">
                  {tags.isPending && !tags.data ? (
                    <>
                      <Skeleton className="h-5 w-11 rounded-[4px]" />
                      <Skeleton className="h-5 w-14 rounded-[4px]" />
                      <Skeleton className="h-5 w-10 rounded-[4px]" />
                    </>
                  ) : (
                    tagList.slice(0, 4).map((tag) => {
                      const count = counts?.tags?.[tag.id] ?? 0;
                      const active = activeSearchTag === tag.id;
                      return (
                        <Link
                          key={tag.id}
                          to={`/search?tag=${encodeURIComponent(tag.id)}`}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium text-[var(--fg-2)] transition-colors duration-[200ms] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]',
                            active && 'bg-[var(--accent-soft)] text-[var(--accent)]',
                          )}
                        >
                          <span
                            className="size-1.5 rounded-full"
                            style={{ backgroundColor: tag.color || 'var(--muted)' }}
                          />
                          {tag.name}
                          {count > 0 && (
                            <span className="font-mono text-[10px] tabular-nums text-[var(--muted)]">
                              {count}
                            </span>
                          )}
                        </Link>
                      );
                    })
                  )}
                </div>
                {tagList.length > 4 && (
                  <>
                    <Collapsible open={showAllTags} contentClassName="flex flex-wrap gap-1 pt-0.5">
                        {tagList.slice(4).map((tag) => {
                          const active = activeSearchTag === tag.id;
                          return (
                            <Link
                              key={tag.id}
                              to={`/search?tag=${encodeURIComponent(tag.id)}`}
                              aria-current={active ? 'page' : undefined}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium text-[var(--fg-2)] transition-colors duration-[200ms] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]',
                                active && 'bg-[var(--accent-soft)] text-[var(--accent)]',
                              )}
                            >
                              <span
                                className="size-1.5 rounded-full"
                                style={{ backgroundColor: tag.color || 'var(--muted)' }}
                              />
                              {tag.name}
                            </Link>
                          );
                        })}
                    </Collapsible>
                    <button
                      type="button"
                      onClick={() => setShowAllTags((v) => !v)}
                      className="inline-flex items-center gap-0.5 rounded-[4px] px-1 py-0.5 text-[11px] font-medium text-[var(--muted)] transition-colors duration-[200ms] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    >
                      {showAllTags
                        ? t('common.collapse')
                        : t('common.expandCount', { count: tagList.length })}
                    </button>
                  </>
                )}
                {!tags.isPending && tagList.length === 0 && (
                  <NavLink
                    to="/tags"
                    className="px-0.5 py-1 text-[11.5px] text-[var(--muted)] hover:text-[var(--fg)]"
                  >
                    {t('nav.newTag')}
                  </NavLink>
                )}
              </div>
            </div>

          </nav>

          <div
            className={cn(
              'space-y-2 border-t border-[var(--line-2)] px-2 py-2.5 [@media(max-height:500px)]:space-y-1 [@media(max-height:500px)]:py-1.5',
              !sidebarCollapsed && 'lg:px-3',
            )}
          >
            {sidebarCollapsed ? (
              <div className="flex flex-col items-center gap-1">
                <Hint label={inboxCount > 0 ? `${t('nav.inbox')} · ${inboxCount}` : t('nav.inbox')} side="right">
                  <NavLink
                    to="/inbox"
                    onMouseEnter={() => handleIntentPreload('/inbox')}
                    onTouchStart={() => handleIntentPreload('/inbox')}
                    className="rail-link relative w-full justify-center px-1"
                    aria-label={t('nav.inbox')}
                  >
                    <Inbox data-no-duotone="1" className="size-[17px] shrink-0" />
                    {inboxCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1.5 right-2 size-1.5 rounded-full bg-[var(--accent)]"
                      />
                    )}
                  </NavLink>
                </Hint>
                <Hint label={t('nav.trash')} side="right">
                  <NavLink
                    to="/trash"
                    onMouseEnter={() => handleIntentPreload('/trash')}
                    onTouchStart={() => handleIntentPreload('/trash')}
                    className="rail-link w-full justify-center px-1"
                    aria-label={t('nav.trash')}
                  >
                    <Trash2 className="size-[17px] shrink-0" />
                  </NavLink>
                </Hint>
                <Hint label={t('nav.commandPalette')} side="right">
                  <button
                    type="button"
                    aria-label={t('nav.commandPalette')}
                    onMouseEnter={() => void loadCommandPalette()}
                    onTouchStart={() => void loadCommandPalette()}
                    onClick={() => window.dispatchEvent(new Event('today:open-command'))}
                    className="rail-link w-full justify-center px-1"
                  >
                    <Command className="size-[17px] shrink-0" />
                  </button>
                </Hint>
              </div>
            ) : (
              <>
                <div className="hidden items-center gap-1 lg:flex">
                  <button
                    type="button"
                    onMouseEnter={() => void loadCommandPalette()}
                    onTouchStart={() => void loadCommandPalette()}
                    onClick={() => window.dispatchEvent(new Event('today:open-command'))}
                    className="flex h-7 flex-1 items-center justify-between rounded-[6px] border border-[var(--line)] bg-[var(--card-2)] px-2 text-[11px] text-[var(--muted)] hover:border-[var(--line-strong)] hover:text-[var(--fg)]"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Search className="size-3" />
                      {t('common.search')}
                    </span>
                    <kbd className="font-mono text-[10px]">⌘K</kbd>
                  </button>
                  <Hint label={inboxCount > 0 ? `${t('nav.inbox')} · ${inboxCount}` : t('nav.inbox')} side="right">
                    <NavLink
                      to="/inbox"
                      aria-label={t('nav.inbox')}
                      onMouseEnter={() => handleIntentPreload('/inbox')}
                      onTouchStart={() => handleIntentPreload('/inbox')}
                      className="relative grid size-7 shrink-0 place-items-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    >
                      <Inbox className="size-3.5" />
                      {inboxCount > 0 && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -top-0.5 -right-0.5 size-2 rounded-full bg-[var(--accent)] ring-1 ring-[var(--surface)]"
                        />
                      )}
                    </NavLink>
                  </Hint>
                  <Hint label={t('nav.trash')} side="right">
                    <NavLink
                      to="/trash"
                      aria-label={t('nav.trash')}
                      onMouseEnter={() => handleIntentPreload('/trash')}
                      onTouchStart={() => handleIntentPreload('/trash')}
                      className="grid size-7 shrink-0 place-items-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    >
                      <Trash2 className="size-3.5" />
                    </NavLink>
                  </Hint>
                  <Hint label={t('nav.shortcutsHint')} side="right">
                    <button
                      type="button"
                      aria-label={t('nav.shortcutsTitle')}
                      onClick={() => setHelpOpen(true)}
                      className="grid size-7 shrink-0 place-items-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    >
                      <HelpCircle className="size-3.5" />
                    </button>
                  </Hint>
                </div>
                <div className="flex flex-col items-center gap-1 lg:hidden">
                  <Hint label={inboxCount > 0 ? `${t('nav.inbox')} · ${inboxCount}` : t('nav.inbox')} side="right">
                    <NavLink
                      to="/inbox"
                      onMouseEnter={() => handleIntentPreload('/inbox')}
                      onTouchStart={() => handleIntentPreload('/inbox')}
                      className="rail-link relative w-full justify-center px-1"
                      aria-label={t('nav.inbox')}
                    >
                      <Inbox data-no-duotone="1" className="size-[17px] shrink-0" />
                      {inboxCount > 0 && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1.5 right-2 size-1.5 rounded-full bg-[var(--accent)]"
                        />
                      )}
                    </NavLink>
                  </Hint>
                  <Hint label={t('nav.trash')} side="right">
                    <NavLink
                      to="/trash"
                      onMouseEnter={() => handleIntentPreload('/trash')}
                      onTouchStart={() => handleIntentPreload('/trash')}
                      className="rail-link w-full justify-center px-1"
                      aria-label={t('nav.trash')}
                    >
                      <Trash2 className="size-[17px] shrink-0" />
                    </NavLink>
                  </Hint>
                  <Hint label={t('nav.commandPalette')} side="right">
                    <button
                      type="button"
                      aria-label={t('nav.commandPalette')}
                      onMouseEnter={() => void loadCommandPalette()}
                      onTouchStart={() => void loadCommandPalette()}
                      onClick={() => window.dispatchEvent(new Event('today:open-command'))}
                      className="rail-link w-full justify-center px-1"
                    >
                      <Command className="size-[17px] shrink-0" />
                    </button>
                  </Hint>
                </div>
              </>
            )}
            <div
              className={cn(
                'flex flex-col items-center gap-1',
                !sidebarCollapsed && 'lg:flex-row lg:justify-between',
              )}
            >
              <Hint label={t('common.settings')} side="right">
                <NavLink
                  to="/settings"
                  onMouseEnter={() => handleIntentPreload('/settings')}
                  onTouchStart={() => handleIntentPreload('/settings')}
                  className={cn(
                    'rail-link w-full justify-center px-1',
                    !sidebarCollapsed && 'lg:flex-1 lg:justify-start lg:px-2.5',
                  )}
                >
                  <Settings className="size-[17px] shrink-0" />
                  <span className={cn('sr-only', !sidebarCollapsed && 'lg:not-sr-only lg:inline')}>
                    {t('common.settings')}
                  </span>
                </NavLink>
              </Hint>
              <div
                className={cn(
                  'flex flex-col items-center gap-0.5',
                  !sidebarCollapsed && 'lg:flex-row',
                )}
              >
                <ThemeToggleButton />
                <AccountMenu />
              </div>
            </div>
          </div>
        </aside>

        {/* Main Column */}
        <div
          className={cn(
            'relative flex min-w-0 flex-1 flex-col transition-[padding-left] duration-[220ms] ease-[var(--ease-out)] motion-reduce:transition-none md:pl-[calc(76px+env(safe-area-inset-left))]',
            !sidebarCollapsed && 'lg:pl-[calc(232px+env(safe-area-inset-left))]',
          )}
        >
          <div
            aria-hidden="true"
            className="mac-titlebar-drag mac-titlebar-surface sticky top-0 z-[var(--z-topbar)] hidden w-full shrink-0 md:block"
          />
          {/* Mobile (<768px) Seamless Native Top Bar (fuses into pushed subpage nav bar) */}
          <header
            ref={mobileHeaderRef}
            className="mobile-topbar fixed inset-x-0 top-0 z-[var(--z-topbar)] flex h-[var(--mobile-top-offset)] items-end justify-between gap-2 border-b pr-[calc(16px+env(safe-area-inset-right))] pl-[calc(16px+env(safe-area-inset-left))] md:hidden"
            style={{
              paddingTop: 'var(--mobile-safe-top)',
            }}
          >
            {subpage ? (
              <div className="grid h-[var(--mobile-header-h)] w-full grid-cols-[1fr_auto_1fr] items-center gap-2">
                <button
                  type="button"
                  onClick={subpage.onBack}
                  className="relative inline-flex h-8 max-w-full justify-self-start items-center gap-0.5 rounded-full border border-[var(--line-2)] bg-[var(--surface)]/92 pl-1.5 pr-3 text-[13.5px] font-medium text-[var(--fg)] shadow-(--shadow-button) transition-[background-color,border-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] after:absolute after:-inset-1.5 after:content-[''] hover:border-[var(--line)] active:scale-[0.97] active:bg-[var(--surface-2)] md:after:hidden"
                >
                  <ChevronLeft className="icon-strong size-4 shrink-0 text-[var(--fg-2)]" />
                  <span className="truncate">{subpage.backLabel}</span>
                </button>
                <span className="max-w-[52vw] truncate text-center text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--fg)]">
                  {subpage.title}
                </span>
                <span aria-hidden />
              </div>
            ) : (
              <>
                <div className="flex h-[var(--mobile-header-h)] min-w-0 items-center gap-2 select-none">
                  <BrandMark size={24} />
                  <span className="mobile-topbar-title truncate text-[18px] font-bold tracking-[-0.025em] text-[var(--fg)]">
                    {mobileTitle}
                  </span>
                </div>
                <div className="flex h-[var(--mobile-header-h)] items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('nav.inbox')}
                    aria-current={location.pathname === '/inbox' ? 'page' : undefined}
                    onTouchStart={() => handleIntentPreload('/inbox')}
                    onClick={() => navigate('/inbox')}
                    className={cn(
                      'relative after:absolute after:-inset-1.5 after:content-[\'\'] md:after:hidden',
                      location.pathname === '/inbox' &&
                        'bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]',
                    )}
                  >
                    <Inbox className="size-[19px]" />
                    {inboxCount > 0 && (
                      <span
                        aria-label={t('nav.inboxPendingAria', { count: inboxCount })}
                        className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] leading-none font-bold text-[var(--accent-fg)] tabular-nums ring-2 ring-[var(--bg)]"
                      >
                        {inboxBadge}
                      </span>
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('common.search')}
                    onClick={() => navigate('/search')}
                    className="relative after:absolute after:-inset-1.5 after:content-[''] md:after:hidden"
                  >
                    <Search className="size-[19px]" />
                  </Button>
                </div>
              </>
            )}
          </header>

          {/* Main Workspace + optional xl docked detail panel */}
          <div className="flex min-w-0 flex-1 xl:flex-row">
            <main
              ref={edgeSwipeRef}
              className={cn(
                'mx-auto flex w-full min-w-0 flex-1 flex-col pt-[calc(var(--mobile-top-offset)+10px)] pr-[calc(16px+env(safe-area-inset-right))] pl-[calc(16px+env(safe-area-inset-left))]',
                ['/plan', '/calendar', '/upcoming', '/matrix'].includes(location.pathname)
                  ? 'max-w-[1120px] md:max-w-[1380px]'
                  : 'max-w-[1120px]',
                hideBottomBar
                  ? 'pb-[calc(24px+var(--safe-bottom))]'
                  : 'pb-[calc(62px+var(--safe-bottom-bar))]',
                'md:pt-[calc(22px+var(--desktop-safe-top)-min(12px,var(--mygo-titlebar-height,0px)))] md:pr-[calc(28px+env(safe-area-inset-right))] md:pb-[calc(28px+env(safe-area-inset-bottom))] md:pl-7 lg:pr-[calc(40px+env(safe-area-inset-right))] lg:pl-10',
              )}
            >
              <OfflineBanner />
              <PullToRefresh
                onRefresh={handlePullRefresh}
                disabled={Boolean(activeDrawerId || adding || shortcutAdding || moreOpen || helpOpen)}
              >
                <div key={location.pathname} className="route-stage">
                  <Outlet />
                </div>
              </PullToRefresh>
            </main>
            {isXL && activeDrawerId && (
              <Suspense fallback={null}>
                <ItemDrawer
                  key={activeDrawerId}
                  id={activeDrawerId}
                  mode="docked"
                  onClose={handleCloseDrawer}
                />
              </Suspense>
            )}
          </div>
        </div>

        {/* Portal bottom chrome to document.body so #root / shell overflow-x:clip never clips fixed layers on WebKit */}
        {typeof document !== 'undefined'
          ? createPortal(mobileBottomChrome, document.body)
          : mobileBottomChrome}

        {/* Mobile "More" Native Bottom Sheet (iOS Inset Grouped) */}
        {(isMobile || moreOpen) && (
          <Sheet
            open={moreOpen}
            onOpenChange={(next) => {
              if (next) setMoreOpen(true);
              else dismissMore();
            }}
          >
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="flex max-h-[min(86dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))] flex-col gap-0 overflow-hidden bg-[var(--bg)] p-0"
          >
            <SheetHeader className="shrink-0 px-4 pt-1 pb-2.5">
              <SheetTitle className="text-center text-[15px] font-semibold">
                {t('common.more')}
              </SheetTitle>
            </SheetHeader>
            <div className="flex-1 space-y-3.5 overflow-y-auto px-3.5 pb-[var(--safe-bottom)]">
              {account.data?.username && (
                <div className="flex min-h-14 w-full items-center gap-2 rounded-[12px] border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5">
                  <button
                    type="button"
                    onPointerDown={() => handleIntentPreload('/settings')}
                    onTouchStart={() => handleIntentPreload('/settings')}
                    onClick={() => navigateFromMore('/settings#security')}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left transition-opacity active:opacity-75"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[15px] font-bold text-[var(--accent)]">
                      {(account.data.display_name || account.data.username)
                        .slice(0, 1)
                        .toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[14.5px] font-semibold text-[var(--fg)]">
                          {account.data.display_name || account.data.username}
                        </span>
                        <span className="shrink-0 rounded-[4px] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg-2)]">
                          {account.data.is_admin === true ? t('common.admin') : t('common.member')}
                        </span>
                      </span>
                      <span className="block truncate font-mono text-[11.5px] text-[var(--muted)]">
                        @{account.data.username}
                      </span>
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 px-2 text-[12.5px] text-[var(--muted)] hover:text-[var(--error)]"
                    onClick={(e) => {
                      e.stopPropagation();
                      void logout();
                    }}
                  >
                    <LogOut className="size-3.5" />
                    {t('common.exit')}
                  </Button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {[
                  { to: '/categories', label: t('nav.lists'), icon: FolderKanban },
                  { to: '/tags', label: t('nav.tags'), icon: Tag },
                  { to: '/trash', label: t('nav.trash'), icon: Trash2 },
                  { to: '/settings', label: t('nav.settings'), icon: Settings },
                ].map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    onPointerDown={() => handleIntentPreload(to)}
                    onTouchStart={() => handleIntentPreload(to)}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateFromMore(to);
                    }}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center justify-start gap-2.5 rounded-[12px] border px-3 py-2.5 text-[13px] font-medium transition-colors active:scale-[0.97]',
                        isActive
                          ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg)] active:bg-[var(--surface-2)]',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          aria-hidden="true"
                          className={cn(
                            'grid size-7 shrink-0 place-items-center rounded-[8px] border',
                            isActive
                              ? 'border-[var(--accent-line)] bg-[var(--surface)]/80'
                              : 'border-[var(--line-2)] bg-[var(--surface-2)]',
                          )}
                        >
                          <Icon className="size-[15px] shrink-0" />
                        </span>
                        <span className="truncate">{label}</span>
                      </>
                    )}
                  </NavLink>
                ))}
              </div>

              {topCategories.length > 0 && (
                <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-3">
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <span className="section-title">{t('nav.myLists')}</span>
                    {categoryList.length > 4 && (
                      <button
                        type="button"
                        onPointerDown={() => handleIntentPreload('/categories')}
                        onTouchStart={() => handleIntentPreload('/categories')}
                        onClick={() => navigateFromMore('/categories')}
                        className="-my-1.5 -mr-1 inline-flex items-center gap-0.5 px-1 py-1.5 text-[11.5px] font-medium text-[var(--muted)] transition-colors active:text-[var(--fg)]"
                      >
                        <span>
                          {t('common.all')} {categoryList.length}
                        </span>
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {topCategories.map((c) => {
                      const to = `/search?category=${encodeURIComponent(c.id)}`;
                      const active = activeSearchCategory === c.id;
                      const count = counts?.categories?.[c.id] ?? 0;
                      return (
                        <Link
                          key={c.id}
                          to={to}
                          aria-current={active ? 'page' : undefined}
                          onPointerDown={() => handleIntentPreload(to)}
                          onTouchStart={() => handleIntentPreload(to)}
                          onClick={(e) => {
                            e.preventDefault();
                            navigateFromMore(to);
                          }}
                          className={cn(
                            'flex h-10 items-center gap-2 rounded-[10px] border border-[var(--line-2)] bg-[var(--card-2)] px-3 text-[13.5px] text-[var(--fg)] transition-colors active:bg-[var(--surface-2)]',
                            active &&
                              'border-[var(--accent-line)] bg-[var(--accent-soft)]/70 font-semibold text-[var(--accent)]',
                          )}
                        >
                          <span className="size-2 shrink-0 rounded-full bg-[var(--accent)]/80" />
                          <span className="min-w-0 flex-1 truncate">{c.name}</span>
                          {count > 0 && (
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                              {count}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}

              {topTags.length > 0 && (
                <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-3">
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <span className="section-title">{t('nav.commonTags')}</span>
                    {tagList.length > 6 && (
                      <button
                        type="button"
                        onPointerDown={() => handleIntentPreload('/tags')}
                        onTouchStart={() => handleIntentPreload('/tags')}
                        onClick={() => navigateFromMore('/tags')}
                        className="-my-1.5 -mr-1 inline-flex items-center gap-0.5 px-1 py-1.5 text-[11.5px] font-medium text-[var(--muted)] transition-colors active:text-[var(--fg)]"
                      >
                        <span>
                          {t('common.all')} {tagList.length}
                        </span>
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {topTags.map((tag) => {
                      const to = `/search?tag=${encodeURIComponent(tag.id)}`;
                      const active = activeSearchTag === tag.id;
                      return (
                        <Link
                          key={tag.id}
                          to={to}
                          aria-current={active ? 'page' : undefined}
                          onPointerDown={() => handleIntentPreload(to)}
                          onTouchStart={() => handleIntentPreload(to)}
                          onClick={(e) => {
                            e.preventDefault();
                            navigateFromMore(to);
                          }}
                          className={cn(
                            'inline-flex h-[30px] items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--card-2)] px-2.5 text-[12px] text-[var(--fg-2)] active:bg-[var(--surface-2)]',
                            active &&
                              'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--fg)]',
                          )}
                        >
                          <span
                            className="size-1.5 rounded-full"
                            style={{ backgroundColor: tag.color || 'var(--muted)' }}
                          />
                          {tag.name}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}

            </div>
          </SheetContent>
        </Sheet>
        )}

        {helpOpen && <ShortcutsDialog open onOpenChange={setHelpOpen} />}
        <FocusPill />
        <Suspense fallback={null}>
          {(adding || shortcutAdding) && (
            <CreateItemDialog
              open={adding || shortcutAdding}
              initialDraft={createDraft}
              onOpenChange={(next) => {
                if (next) {
                  setAdding(true);
                } else {
                  if (adding) setAdding(false);
                  setShortcutAdding(false);
                  setCreateDraft(undefined);
                }
              }}
            />
          )}
        </Suspense>
        <Suspense fallback={null}>
          {!isXL && activeDrawerId && (
            <ItemDrawer key={activeDrawerId} id={activeDrawerId} onClose={handleCloseDrawer} />
          )}
          {cmdMounted && <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} />}
        </Suspense>
      </div>
    </TooltipProvider>
    </ActiveItemIdContext.Provider>
  );
}

function AccountMenu() {
  const { t } = useI18n();
  const account = useAccount();
  const logout = useLogout();
  const user = account.data;

  return (
    <DropdownMenu>
      <Hint label={t('nav.account')} side="right">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('nav.account')}>
            <UserRound className="size-4 text-[var(--fg-2)]" />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-44">
        {user?.username && (
          <>
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-medium text-[var(--fg)]">
                  {user.display_name || user.username}
                </p>
                <p className="truncate font-mono text-[11px] text-[var(--muted)]">
                  @{user.username}
                </p>
              </div>
              <span className="shrink-0 rounded-[4px] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg-2)]">
                {user.is_admin === true ? t('common.admin') : t('common.member')}
              </span>
            </div>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => void logout()}>
          <LogOut className="size-4" />
          {t('common.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
