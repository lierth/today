import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CheckSquare,
  CloudSun,
  CreditCard,
  Flame,
  RefreshCw,
  ChevronRight,
  Sparkles,
  Sun,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Habit, HabitsPayload, Priority } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { translate, useI18n } from '@/lib/i18n';
import { useItemDialog } from '@/lib/itemDialog';
import {
  keys,
  useCarry,
  useCategories,
  useDays,
  useDevices,
  useHabits,
  useItemActions,
  usePatchItem,
  useRefreshLists,
  useReorder,
  useSubscriptions,
  useToday,
  useUndo,
} from '@/lib/queries';
import { formatSubAmount } from '@/lib/subscriptions';
import { SubscriptionIcon } from '@/lib/subscriptionIcons';
import { flagsForPriority } from '@/lib/priority';
import { isoDate, itemClock, tomorrow } from '@/lib/schedule';
import { useListKeyboardNav } from '@/lib/useListKeyboardNav';
import { useIsMobile, useIsXL } from '@/lib/useIsMobile';
import { haptic } from '@/lib/haptics';
import { getLucideIcon } from '@/lib/icons';
import {
  burstCheckSpark,
  captureElementRects,
  playFlipTransitions,
} from '@/lib/overdrive';
import {
  estimateNextStreak,
  formatHabitCheckinToast,
  getDayClearMessage,
  getTodayEmptySubtitle,
  isStreakMilestone,
} from '@/lib/delight';
import { HorizonDayStamp } from '@/components/HorizonDayStamp';
import { useConfirm } from '@/components/Confirm';
import { BulkActionBar } from '@/components/BulkActionBar';
import { ListSortMenu, sortItems, useListSort } from '@/components/ListSortMenu';
import { ItemRow } from '@/components/ItemRow';
import { Button } from '@/components/ui/button';
import { Collapsible } from '@/components/ui/collapsible';
import { Skeleton, TaskListSkeleton } from '@/components/ui/skeleton';
import { QuickAdd } from '@/components/QuickAdd';

const LazyItemList = lazy(() =>
  import('@/components/ItemList').then((m) => ({ default: m.ItemList })),
);
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { HabitCheckinSheet } from '@/components/HabitCheckinSheet';
import { MIN_REFRESH_SPIN_MS, runWithMinDuration } from '@/components/PullToRefresh';
import { cn } from '@/lib/utils';

function extractDayNumber(day?: { key?: string; label?: string }) {
  if (day?.key) {
    const parts = day.key.split('-');
    if (parts[2]) return parts[2];
  }
  const m = day?.label?.match(/(\d{1,2})日?/);
  return m?.[1] ? m[1].padStart(2, '0') : '--';
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function parseEnglishDay(key?: string) {
  if (!key) return null;
  const d = new Date(`${key}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const month = EN_MONTHS[d.getMonth()]!;
  const weekday = EN_WEEKDAYS[d.getDay()]!;
  return {
    monthYear: `${month} ${d.getFullYear()}`,
    shortDate: `${month} ${d.getDate()}`,
    weekday,
  };
}

function extractMonthLabel(day?: { key?: string; label?: string }) {
  if (day?.key) {
    const parts = day.key.split('-');
    if (parts.length === 3) {
      return translate('today.yearMonth', { year: Number(parts[0]), month: Number(parts[1]) });
    }
  }
  return day?.label ?? translate('common.today');
}

function parseWeatherTile(line?: string): {
  city: string;
  cond: string;
  temp: string;
  sub: string;
} {
  if (!line) {
    return {
      city: translate('today.weatherUnconfigured'),
      cond: '—',
      temp: '--',
      sub: translate('today.weatherSetupHint'),
    };
  }
  const parts = line
    .split(/[·・]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const city = parts[0] || translate('today.weatherFallback');
  const cond = parts[1] || '';
  const wind = parts[2] || '';
  const range = parts[3] || '';
  const tempMatch = range.match(/(-?\d+)/);
  return {
    city: cond ? `${city} · ${cond}` : city,
    cond,
    temp: tempMatch?.[1] ? `${tempMatch[1]}°` : range || '--',
    sub: [wind, range].filter(Boolean).join(' · ') || line,
  };
}

function formatNowHHMM(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function TodayClock({ className }: { className?: string }) {
  const [clock, setClock] = useState(formatNowHHMM);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = formatNowHHMM();
      setClock((prev) => (prev === next ? prev : next));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className={className}>{clock}</span>;
}

export function TodayPage() {
  const { itemId, openItem, closeItem } = useItemDialog();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const today = useToday();
  const devices = useDevices();
  const refresh = useRefreshLists();
  const actions = useItemActions();
  const patchItem = usePatchItem();
  const carry = useCarry();
  const { t, locale } = useI18n();
  const isEn = locale === 'en';
  const reorder = useReorder();
  const undo = useUndo();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const [sortKey, setSortKey] = useListSort('today:sort:today');
  const [carriedOpen, setCarriedOpen] = useState(false);
  const [closedOpen, setClosedOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [daysOpen, setDaysOpen] = useState(true);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [rulerSheen, setRulerSheen] = useState(false);
  const [checkinHabit, setCheckinHabit] = useState<Habit | null>(null);
  const [quickCheckinId, setQuickCheckinId] = useState('');
  const progressDesktopRef = useRef<HTMLDivElement | null>(null);
  const progressMobileRef = useRef<HTMLDivElement | null>(null);
  const rulerSheenTimerRef = useRef<number | null>(null);
  const prevProgressRef = useRef<{ done: number; total: number } | null>(null);
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const flipSnapshotRef = useRef<Map<string, DOMRect> | null>(null);
  const spinningRefresh = today.isFetching || manualRefreshing;

  const daysQuery = useDays();
  const habitsQuery = useHabits(false);
  const subsQuery = useSubscriptions();

  const dueSubs = useMemo(
    () =>
      (subsQuery.data?.subscriptions ?? [])
        .filter((s) => s.status === 'active' && s.days_delta <= 7)
        .sort((a, b) => a.days_delta - b.days_delta),
    [subsQuery.data?.subscriptions],
  );

  const highlightDays = (() => {
    const list = (daysQuery.data?.events ?? []).filter((e) => e.kind !== 'bucket');
    const seen = new Set<string>();
    const picked: typeof list = [];
    for (const e of list) {
      if (e.pinned && !e.done && !seen.has(e.id)) {
        seen.add(e.id);
        picked.push(e);
        if (picked.length >= 2) return picked;
      }
    }
    for (const e of list) {
      if (e.kind === 'countdown' && !e.done && e.days_delta >= 0 && e.days_delta <= 7 && !seen.has(e.id)) {
        seen.add(e.id);
        picked.push(e);
        if (picked.length >= 2) return picked;
      }
    }
    return picked;
  })();
  const todayHabits = habitsQuery.data?.habits ?? [];
  const activeTimers = habitsQuery.data?.active_timers ?? [];

  useEffect(() => {
    return () => {
      if (rulerSheenTimerRef.current !== null) window.clearTimeout(rulerSheenTimerRef.current);
    };
  }, []);

  const handleQuickCheckin = (h: Habit, triggerEl?: HTMLElement | null) => {
    const sub = h.subprojects?.[0];
    if (!sub || h.subprojects.length !== 1 || sub.kind !== 'count') {
      setCheckinHabit(h);
      return;
    }
    if (quickCheckinId === h.id) return;
    haptic('success');
    const dateKey = today.data?.day.key || isoDate(new Date());
    const nextStreak = estimateNextStreak(h, dateKey);
    if (isStreakMilestone(nextStreak) && triggerEl) {
      burstCheckSpark(triggerEl);
    }
    setQuickCheckinId(h.id);
    const step = sub.step || 1;
    const prevHabits = queryClient.getQueryData<HabitsPayload>(keys.habits);
    queryClient.setQueryData<HabitsPayload>(keys.habits, (cur) => {
      if (!cur) return cur;
      return {
        ...cur,
        habits: cur.habits.map((it) => {
          if (it.id !== h.id) return it;
          return {
            ...it,
            done_today: true,
            total_logs: it.total_logs + 1,
            subprojects: it.subprojects.map((sp) =>
              sp.id === sub.id
                ? {
                    ...sp,
                    today_total: sp.today_total + step,
                    log_count: sp.log_count + 1,
                  }
                : sp,
            ),
          };
        }),
      };
    });
    toast.success(
      formatHabitCheckinToast({
        name: h.name,
        stepText: `+${step}${sub.unit || ''}`,
        nextStreak,
      }),
    );
    void api
      .checkinHabit(h.id, {
        date_local: today.data?.day.key,
        entries: [{ subproject_id: sub.id, value: step }],
      })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: keys.habits });
        void queryClient.invalidateQueries({ queryKey: ['habit-timeline'], refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: ['habit-stats'], refetchType: 'none' });
      })
      .catch((err) => {
        if (prevHabits !== undefined) queryClient.setQueryData(keys.habits, prevHabits);
        toast.error(formatUserError(err));
      })
      .finally(() => {
        setQuickCheckinId('');
      });
  };

  const handleManualRefresh = () => {
    if (spinningRefresh) return;
    setManualRefreshing(true);
    void runWithMinDuration(today.refetch(), MIN_REFRESH_SPIN_MS).finally(() =>
      setManualRefreshing(false),
    );
  };

  const data = today.data;
  const items = data?.items ?? [];
  const carried = data?.carried ?? [];
  const total = data?.total ?? 0;
  const done = data?.done ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const weather = parseWeatherTile(data?.weather);
  const primaryDevice = devices.data?.devices?.[0];
  const categoryNameById = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c.name])),
    [categories.data],
  );
  const openItemsRaw = useMemo(() => items.filter((it) => it.status === 'open'), [items]);
  const openItems = useMemo(
    () => sortItems(openItemsRaw, sortKey, categoryNameById),
    [openItemsRaw, sortKey, categoryNameById],
  );
  const closedItems = useMemo(() => items.filter((it) => it.status !== 'open'), [items]);
  const doneCount = useMemo(
    () => closedItems.filter((it) => it.status === 'done').length,
    [closedItems],
  );
  const cancelCount = useMemo(
    () => closedItems.filter((it) => it.status === 'cancelled').length,
    [closedItems],
  );
  const hasOnlineDevice = Boolean(devices.data?.devices?.some((d) => d.online));
  const isXL = useIsXL();
  const kbdNav = useListKeyboardNav({
    items: openItems,
    enabled: !isMobile && !bulkMode,
    isDockedOpen: isXL && Boolean(itemId),
    onOpen: openItem,
    onCloseDetail: closeItem,
    onToggleDone: (it, nextDone) => {
      flipSnapshotRef.current = captureElementRects(listWrapRef.current);
      actions(it, () => openItem(it.id)).onToggle(nextDone);
    },
    onSetPriority: (it, pri) => {
      patchItem.mutate({ id: it.id, patch: flagsForPriority(pri) });
    },
    onMoveTomorrow: (it) => {
      const nextDay = tomorrow(data?.day.key || isoDate(new Date()));
      flipSnapshotRef.current = captureElementRects(listWrapRef.current);
      patchItem.mutate({ id: it.id, patch: { date: nextDay } });
    },
    onDelete: (it) => actions(it, () => openItem(it.id)).onDelete(),
  });
  const listSig = items.map((it) => `${it.id}:${it.status}`).join('|') + `|${sortKey}`;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const exitBulk = () => {
    setBulkMode(false);
    setSelectedIds([]);
  };
  const toggleSelectAll = () => {
    setSelectedIds((prev) =>
      prev.length === openItems.length ? [] : openItems.map((it) => it.id),
    );
  };
  const runBulkPatch = async (
    patch: Parameters<typeof api.patch>[1],
    successLabel: string,
  ) => {
    if (selectedIds.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedIds.map((id) => api.patch(id, patch)));
      await refresh();
      toast.success(successLabel);
      exitBulk();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBulkBusy(false);
    }
  };
  const handleBulkDelete = async () => {
    if (selectedIds.length === 0 || bulkBusy) return;
    const ok = await confirm(
      t('today.bulkDeleteTitle', { count: selectedIds.length }),
      t('today.bulkDeleteDesc'),
      true,
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedIds.map((id) => api.remove(id)));
      await refresh();
      toast.success(t('today.bulkDeleted', { count: selectedIds.length }));
      exitBulk();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBulkBusy(false);
    }
  };

  useEffect(() => {
    if (!data) return;
    const prev = prevProgressRef.current;
    if (prev && prev.total > 0 && prev.done < prev.total && total > 0 && done === total) {
      haptic('success');
      setRulerSheen(true);
      if (rulerSheenTimerRef.current !== null) window.clearTimeout(rulerSheenTimerRef.current);
      rulerSheenTimerRef.current = window.setTimeout(() => {
        setRulerSheen(false);
        rulerSheenTimerRef.current = null;
      }, 700);
    }
    prevProgressRef.current = { done, total };
  }, [data, done, total]);

  useLayoutEffect(() => {
    const prev = flipSnapshotRef.current;
    if (!prev) return;
    flipSnapshotRef.current = null;
    playFlipTransitions(prev, listWrapRef.current);
  }, [listSig]);

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      {/* Mobile (<768px) Native Compact Today Summary Card */}
      {today.isPending && !data ? (
        <div
          className="flex items-center justify-between gap-3 rounded-[16px] border border-[var(--line)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow-card)] md:hidden"
          aria-label={t('today.loadingSummary')}
        >
          <div className="space-y-2">
            <Skeleton className="h-5 w-36 rounded-full" />
            <Skeleton className="h-3.5 w-44 rounded-full" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="size-10 rounded-full" />
            <Skeleton className="size-8 rounded-full" />
          </div>
        </div>
      ) : (() => {
        const enDay = isEn ? parseEnglishDay(data?.day.key) : null;
        const mobileTitle = enDay ? enDay.shortDate : data?.day.label || t('common.today');
        const mobileWeekday = enDay ? enDay.weekday : data?.day.weekday;
        const mobileLunar = isEn ? '' : data?.day.lunar;
        return (
        <div className="tile-clock flex items-center justify-between gap-3 rounded-[var(--radius-surface)] border px-4 py-3 shadow-[var(--shadow-card)] md:hidden">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              {isMobile ? (
                <h1 className="truncate text-[20px] font-bold tracking-[-0.025em] text-[var(--fg)] tabular-nums">
                  {mobileTitle}
                </h1>
              ) : (
                <span className="truncate text-[20px] font-bold tracking-[-0.025em] text-[var(--fg)] tabular-nums">
                  {mobileTitle}
                </span>
              )}
              {mobileWeekday && (
                <span className="shrink-0 text-[13px] font-semibold text-[var(--muted)]">
                  {mobileWeekday}
                </span>
              )}
            </div>
            {(mobileLunar || data?.weather) && (
              <button
                type="button"
                onClick={() => navigate('/settings#weather')}
                className="mt-1 flex max-w-full items-center gap-1.5 text-left text-[12px] text-[var(--muted)] active:opacity-70"
              >
                {mobileLunar && <span className="shrink-0">{mobileLunar}</span>}
                {mobileLunar && data?.weather && <span aria-hidden>·</span>}
                {data?.weather && (
                  <span className="inline-flex min-w-0 items-center gap-1 truncate">
                    <CloudSun className="size-3.5 shrink-0 text-[var(--warn)]" />
                    <span className="truncate">
                      {weather.city} {weather.temp}
                    </span>
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div
              ref={progressMobileRef}
              data-ring-glow={rulerSheen ? '1' : undefined}
              className="relative grid size-11 place-items-center"
              aria-label={t('today.doneProgress', { done, total })}
            >
              <svg className="size-11 -rotate-90" viewBox="0 0 40 40" aria-hidden>
                <circle
                  cx="20"
                  cy="20"
                  r="16.5"
                  fill="none"
                  stroke="var(--line)"
                  strokeWidth="3.2"
                />
                <circle
                  cx="20"
                  cy="20"
                  r="16.5"
                  fill="none"
                  stroke={total > 0 && done >= total ? 'var(--success)' : 'var(--accent)'}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeDasharray={103.67}
                  strokeDashoffset={103.67 * (1 - pct / 100)}
                  style={{ transition: 'stroke-dashoffset 360ms var(--ease-out)' }}
                />
              </svg>
              <span className="absolute font-mono text-[11px] font-bold tabular-nums text-[var(--fg)]">
                {done}/{total}
              </span>
            </div>
            <button
              type="button"
              aria-label={t('common.refresh')}
              onClick={handleManualRefresh}
              disabled={spinningRefresh}
              className="relative grid size-9 place-items-center rounded-full text-[var(--muted)] after:absolute after:-inset-1.5 after:content-[''] active:bg-[var(--surface-2)] md:after:hidden"
            >
              <RefreshCw className={cn('size-4', spinningRefresh && 'spinning')} />
            </button>
          </div>
        </div>
        );
      })()}

      {/* 4-Tile Bento Dashboard Strip (PC/Pad only) */}
      {today.isPending && !data ? (
        <section className="bento-row" aria-label={t('today.loadingBoard')}>
          <div className="bento-card justify-between">
            <div className="flex items-start justify-between">
              <div className="space-y-2">
                <Skeleton className="h-3 w-20 rounded-full" />
                <Skeleton className="h-9 w-12" />
              </div>
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
            <Skeleton className="mt-3 h-3 w-24 rounded-full" />
          </div>
          <div className="bento-card justify-between">
            <Skeleton className="h-3.5 w-20 rounded-full" />
            <div className="space-y-1.5">
              <Skeleton className="h-7 w-14" />
              <Skeleton className="h-3 w-28 rounded-full" />
            </div>
          </div>
          <div className="bento-card justify-between">
            <div className="flex justify-between">
              <Skeleton className="h-3 w-14 rounded-full" />
              <Skeleton className="h-3 w-8 rounded-full" />
            </div>
            <Skeleton className="mt-3 h-7 w-full rounded-[4px]" />
          </div>
          <div className="bento-card justify-between">
            <div className="space-y-1.5">
              <Skeleton className="h-2.5 w-full rounded-full" />
              <Skeleton className="h-2.5 w-4/5 rounded-full" />
              <Skeleton className="h-2.5 w-3/5 rounded-full" />
            </div>
            <Skeleton className="mt-2 h-2.5 w-20 rounded-full" />
          </div>
        </section>
      ) : (
        <section className="bento-row" aria-label={t('today.boardAria')}>
          {/* Tile 1: Clock / Date / Progress */}
          {(() => {
            const enDay = isEn ? parseEnglishDay(data?.day.key) : null;
            const monthWeekday = enDay
              ? `${enDay.monthYear} · ${enDay.weekday}`
              : `${extractMonthLabel(data?.day)}${data?.day.weekday ? ` · ${data.day.weekday}` : ''}`;
            const topRightLabel = isEn ? t('common.today') : data?.day.lunar || t('today.lunarFallback');
            return (
          <div className="bento-card tile-clock">
            <div className="flex items-start justify-between gap-1.5">
              <div className="min-w-0">
                <div className="whitespace-nowrap text-[10px] font-bold opacity-75 sm:text-[11px]">
                  {monthWeekday}
                </div>
                {isMobile ? (
                  <div className="mt-1 text-[34px] leading-none font-bold tracking-[-0.04em] tabular-nums sm:text-[38px]">
                    {extractDayNumber(data?.day)}
                  </div>
                ) : (
                  <h1 className="mt-1 text-[34px] leading-none font-bold tracking-[-0.04em] tabular-nums sm:text-[38px]">
                    <span className="sr-only">{t('common.today')} </span>
                    {extractDayNumber(data?.day)}
                  </h1>
                )}
              </div>
              <div className="shrink-0 text-right">
                <div className="whitespace-nowrap text-[10px] font-bold opacity-75 sm:text-[11px]">
                  {topRightLabel}
                </div>
                <div className="mt-1.5 font-mono text-[14px] font-extrabold tabular-nums sm:text-[16px]">
                  <TodayClock />
                </div>
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-end gap-1 text-[10.5px] font-semibold opacity-80 sm:text-[11px]">
              <button
                type="button"
                aria-label={t('common.refresh')}
                onClick={handleManualRefresh}
                disabled={spinningRefresh}
                className="relative grid size-7 place-items-center rounded-full after:absolute after:-inset-2 after:content-[''] hover:bg-[var(--pill-hover)] md:size-6 md:after:hidden"
              >
                <RefreshCw className={cn('size-3.5', spinningRefresh && 'spinning')} />
              </button>
            </div>
          </div>
            );
          })()}

          {/* Tile 2: Weather */}
          <button
            type="button"
            onClick={() => navigate('/settings#weather')}
            className="bento-card tile-weather text-left transition-transform active:scale-[0.98]"
          >
            <div className="flex w-full items-center justify-between gap-1">
              <span className="truncate text-[11.5px] font-bold opacity-90">{weather.city}</span>
              <CloudSun className="size-4.5 shrink-0 text-[var(--warn)]" />
            </div>
            <div>
              <div className="text-[26px] leading-tight font-extrabold tracking-[-0.03em] text-[var(--fg)] tabular-nums">
                {weather.temp}
              </div>
              <div className="truncate text-[11px] opacity-80">{weather.sub}</div>
            </div>
          </button>

          {/* Tile 3: Quiet 16-tick Progress Ruler */}
          <div ref={progressDesktopRef} className="bento-card tile-dial">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[12px] font-semibold tabular-nums text-[var(--fg-2)]">
                {done}/{total}
              </span>
              <span
                className={cn(
                  'font-mono text-[12px] font-bold tabular-nums',
                  total > 0 && done >= total ? 'text-[var(--success)]' : 'text-[var(--fg)]',
                )}
              >
                {pct}%
              </span>
            </div>
            <div
              className="mt-2.5 flex h-[28px] items-end gap-[3.5px]"
              data-ruler-sheen={rulerSheen ? '1' : undefined}
              aria-label={t('today.donePct', { pct })}
            >
              {Array.from({ length: 16 }).map((_, i) => {
                const allDone = total > 0 && done >= total;
                const filled = (i + 1) / 16 <= (total > 0 ? done / total : 0);
                const milestone = (i + 1) % 4 === 0;
                return (
                  <span
                    key={i}
                    className="flex-1 rounded-[2px] transition-[background-color,transform] duration-[280ms] ease-[var(--ease-out)]"
                    style={{
                      height: milestone ? '100%' : '56%',
                      transitionDelay: filled ? `${Math.min(i * 14, 210)}ms` : '0ms',
                      backgroundColor: filled
                        ? allDone
                          ? 'var(--success)'
                          : 'var(--accent)'
                        : 'var(--line)',
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* Tile 4: Mini 400x300 RLCD Hardware Frame */}
          <button
            type="button"
            onClick={() => navigate('/settings#board-theme')}
            className="bento-card tile-rlcd text-left transition-transform active:scale-[0.98]"
          >
            <div className="flex w-full items-center justify-between border-b border-[var(--line)] pb-1 font-mono text-[10px]">
              <span className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--fg)]">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    primaryDevice
                      ? primaryDevice.online
                        ? 'bg-[var(--success)]'
                        : 'bg-[var(--warning)]'
                      : 'bg-[var(--faint)]',
                  )}
                />
                <span className="truncate">{primaryDevice?.name || t('today.einkLabel')}</span>
              </span>
              <TodayClock className="shrink-0 tabular-nums text-[var(--muted)]" />
            </div>
            <div className="mt-2 flex w-full items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[12px] font-semibold text-[var(--fg)]">
                  {primaryDevice
                    ? primaryDevice.online
                      ? t('common.online')
                      : t('common.offline')
                    : t('common.unbound')}
                </div>
                <div className="truncate font-mono text-[10px] text-[var(--muted)]">
                  {primaryDevice?.theme || primaryDevice?.effective_theme || t('boardTheme.deskSplit')}
                </div>
              </div>
              <div className="shrink-0 text-right font-mono text-[10.5px] font-semibold tabular-nums text-[var(--fg-2)]">
                {primaryDevice?.battery_label && primaryDevice.battery_label !== '—'
                  ? primaryDevice.battery_label
                  : primaryDevice?.climate && primaryDevice.climate !== '—'
                    ? primaryDevice.climate
                    : t('today.configureScreen')}
              </div>
            </div>
          </button>
        </section>
      )}

      {/* Collapsible countdown / anniversary strip */}
      {highlightDays.length > 0 && (
        <div className="ui-panel overflow-hidden">
          <button
            type="button"
            aria-expanded={daysOpen}
            onClick={() => setDaysOpen((v) => !v)}
            className="flex min-h-9 w-full items-center justify-between gap-2 px-3.5 py-1.5 text-left transition-colors hover:bg-[var(--surface-2)]/60"
          >
            <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fg-2)]">
              <Sparkles className="size-3.5 text-[var(--accent)]" />
              {t('today.countdownHeader', { count: highlightDays.length })}
            </span>
            <ChevronRight
              className={cn(
                'size-3.5 text-[var(--muted)] transition-transform duration-[220ms] ease-[var(--ease-out)]',
                daysOpen && 'rotate-90',
              )}
            />
          </button>
          <Collapsible open={daysOpen}>
              <div className="divide-y divide-[var(--line-2)] border-t border-[var(--line-2)]">
                {highlightDays.map((dayEv) => {
                  const isToday = dayEv.kind === 'countdown' && dayEv.days_delta === 0;
                  const isSoon =
                    dayEv.kind === 'countdown' && dayEv.days_delta > 0 && dayEv.days_delta <= 7;
                  return (
                    <button
                      key={dayEv.id}
                      type="button"
                      onClick={() => navigate('/days')}
                      className="flex min-h-10 w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)]"
                    >
                      <span className="truncate text-[13px] font-medium text-[var(--fg)]">
                        {dayEv.title}
                      </span>
                      <span
                        className={cn(
                          'flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11.5px] font-semibold tabular-nums',
                          isToday
                            ? 'bg-[var(--error-soft)] text-[var(--error)]'
                            : isSoon
                              ? 'bg-[var(--warning-soft)] text-[var(--warning)]'
                              : dayEv.kind === 'countup'
                                ? 'bg-[var(--success-soft)] text-[var(--success)]'
                                : 'bg-[var(--accent-soft)] text-[var(--accent)]',
                        )}
                      >
                        {dayEv.kind === 'countdown'
                          ? dayEv.days_delta === 0
                            ? t('common.today')
                            : dayEv.days_delta > 0
                              ? t('today.daysLeft', { count: dayEv.days_delta })
                              : t('today.daysPassed', { count: Math.abs(dayEv.days_delta) })
                          : t('today.daysElapsed', { count: Math.abs(dayEv.days_delta) })}
                      </span>
                    </button>
                  );
                })}
              </div>
          </Collapsible>
        </div>
      )}

      {dueSubs.length > 0 && (() => {
        const nearest = dueSubs[0]!;
        const isUrgent = nearest.days_delta <= 0;
        const isSoon = nearest.days_delta > 0 && nearest.days_delta <= 3;
        const badgeText =
          nearest.days_delta === 0
            ? t('subs.dueToday')
            : nearest.days_delta > 0
              ? t('subs.dueInDays', { days: nearest.days_delta })
              : t('subs.overdueDays', { days: Math.abs(nearest.days_delta) });
        return (
          <button
            type="button"
            onClick={() => navigate('/subscriptions')}
            className="ui-panel flex min-h-10 w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)]"
          >
            <span className="flex min-w-0 items-center gap-2">
              {dueSubs.length === 1 ? (
                <SubscriptionIcon sub={nearest} className="size-3.5 shrink-0 text-[var(--fg)]" />
              ) : (
                <CreditCard className="size-3.5 shrink-0 text-[var(--warning)]" />
              )}
              <span className="truncate text-[13px] font-medium text-[var(--fg)]">
                {t('subs.todayDueSummary', {
                  count: dueSubs.length,
                  name: nearest.name,
                  amount: formatSubAmount(nearest.amount_cents, nearest.currency),
                })}
              </span>
            </span>
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                isUrgent
                  ? 'bg-[var(--error-soft)] text-[var(--error)]'
                  : isSoon
                    ? 'bg-[var(--warning-soft)] text-[var(--warning)]'
                    : 'bg-[var(--accent-soft)] text-[var(--accent)]',
              )}
            >
              {badgeText}
            </span>
          </button>
        );
      })()}

      {/* Overdue carry-over banner with smooth expand/collapse */}
      {carried.length > 0 && (
        <div className="ui-panel overflow-hidden">
          <div className="flex min-h-10 items-center justify-between gap-2 bg-[var(--accent-soft)]/50 px-3.5 py-1.5">
            <button
              type="button"
              aria-expanded={carriedOpen}
              onClick={() => setCarriedOpen((v) => !v)}
              className="flex flex-1 items-center gap-1.5 text-left text-[12.5px] font-semibold text-[var(--fg)]"
            >
              <ChevronRight
                className={cn(
                  'size-3.5 text-[var(--accent)] transition-transform duration-[260ms] ease-[var(--ease-out)]',
                  carriedOpen && 'rotate-90',
                )}
              />
              {t('today.carriedHeading')}
              <span className="rounded-full bg-[var(--accent)] px-1.5 py-0 font-mono text-[11px] font-bold tabular-nums text-[var(--accent-fg)]">
                {carried.length}
              </span>
            </button>
            <Button
              size="xs"
              variant="outline"
              disabled={carry.isPending}
              onClick={() => carry.mutate({ ids: [], all: true })}
            >
              {t('today.carryAll')}
            </Button>
          </div>
          <Collapsible open={carriedOpen}>
              <div className="divide-y divide-[var(--line-2)] border-t border-[var(--line)]">
                {carried.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-h-10 items-center justify-between gap-2 px-3.5 py-1.5 transition-colors duration-[200ms] hover:bg-[var(--card-2)]"
                  >
                    <button
                      type="button"
                      onClick={() => openItem(item.id)}
                      className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-[var(--fg)] hover:text-[var(--accent)]"
                    >
                      {item.title}
                    </button>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                      {item.day_label || item.date_local}
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={carry.isPending}
                      onClick={() => carry.mutate({ ids: [item.id] })}
                    >
                      {t('today.carryOne')}
                    </Button>
                  </div>
                ))}
              </div>
          </Collapsible>
        </div>
      )}

      {/* Quick add bar */}
      <QuickAdd
        placeholder={t('today.addPlaceholder')}
        onSaved={(created) => {
          void refresh();
          if (!created) {
            toast.success(t('today.addedToday'));
            return;
          }
          const clock = itemClock(created);
          const clockSuffix = clock ? ` ${clock}` : '';
          const todayKey = data?.day.key;
          if (created.inbox) {
            toast.success(t('today.addedInbox'));
          } else if (todayKey && created.date_local === tomorrow(todayKey)) {
            toast.success(t('today.addedTomorrow', { clock: clockSuffix }));
          } else if (created.date_local && created.date_local !== todayKey) {
            toast.success(t('today.addedDate', { date: created.date_local, clock: clockSuffix }));
          } else {
            toast.success(
              clock ? t('today.addedTodayClock', { clock }) : t('today.addedToday'),
            );
          }
        }}
      />

      {/* Today lightweight quick habit check-in strip (promoted above main task list) */}
      {todayHabits.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/habits')}
                className="section-title inline-flex items-center gap-1.5 hover:text-[var(--fg)]"
              >
                <Flame className="size-3 text-[var(--accent)]" />
                {t('today.habitsHeading')}
              </button>
              {todayHabits.every((h) => h.done_today) && (
                <span className="text-[11px] font-medium text-[var(--success)]">
                  {t('today.habitsAllDone')}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => navigate('/habits')}
              className="text-[11.5px] text-[var(--muted)] hover:text-[var(--fg)]"
            >
              {t('common.all')}
            </button>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {todayHabits.map((h) => {
              const Icon = getLucideIcon(h.icon);
              const isSimpleCount =
                h.subprojects?.length === 1 && h.subprojects[0]?.kind === 'count';
              const busy = quickCheckinId === h.id;
              return (
                <div
                  key={h.id}
                  className={cn(
                    'inline-flex h-9 shrink-0 items-center rounded-full border transition-colors',
                    h.done_today
                      ? 'border-transparent bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--line-strong)]',
                  )}
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => void handleQuickCheckin(h, e.currentTarget)}
                    className={cn(
                      'inline-flex h-full items-center gap-2 pl-3 text-[12.5px] font-medium active:scale-[0.97]',
                      isSimpleCount ? 'pr-1.5' : 'pr-3',
                    )}
                  >
                    {h.done_today ? (
                      <Check className="size-3.5 stroke-[2.5]" />
                    ) : (
                      <span
                        className="grid size-4 place-items-center"
                        style={{ color: h.color || 'var(--accent)' }}
                      >
                        <Icon className="size-3.5" />
                      </span>
                    )}
                    <span>{h.name}</span>
                  </button>
                  {isSimpleCount && (
                    <button
                      type="button"
                      aria-label={t('today.openHabitAria', { name: h.name })}
                      onClick={() => setCheckinHabit(h)}
                      className="grid h-full w-6 place-items-center rounded-r-full pr-1 text-[var(--muted)] hover:text-[var(--fg)]"
                    >
                      <ChevronRight className="size-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Ticket Row list */}
      {today.isPending && !data ? (
        <TaskListSkeleton rows={4} />
      ) : today.error && !data ? (
        <InlineAlert>{formatUserError(today.error)}</InlineAlert>
      ) : items.length === 0 ? (
        <EmptyState
          tone="warning"
          icon={<Sun className="size-5" />}
          title={t('today.emptyTitle')}
          description={getTodayEmptySubtitle()}
          compact
        />
      ) : (
        <div ref={listWrapRef} className="space-y-3">
          {/* Compact toolbar: sort + multi-select */}
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="section-title tabular-nums">
              {openItems.length > 0
                ? t('today.openHeadingCount', { count: openItems.length })
                : t('today.openHeading')}
            </span>
            <div className="flex items-center gap-1.5">
              <ListSortMenu value={sortKey} onChange={setSortKey} />
              {openItems.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant={bulkMode ? 'secondary' : 'outline'}
                  onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
                >
                  <CheckSquare className="size-3.5" />
                  {bulkMode ? t('common.exitMultiSelect') : t('common.multiSelect')}
                </Button>
              )}
            </div>
          </div>

          {bulkMode && openItems.length > 0 && (
            <BulkActionBar
              selectedIds={selectedIds}
              totalCount={openItems.length}
              busy={bulkBusy}
              onToggleAll={toggleSelectAll}
              onCancel={exitBulk}
              onMoveTomorrow={() => {
                const nextDay = tomorrow(data?.day.key || isoDate(new Date()));
                void runBulkPatch(
                  { date: nextDay },
                  t('today.bulkMovedTomorrow', { count: selectedIds.length }),
                );
              }}
              onSetPriority={(priority: Priority) =>
                void runBulkPatch(
                  flagsForPriority(priority),
                  t('today.bulkUpdatedPriority', { count: selectedIds.length }),
                )
              }
              onMoveCategory={(categoryId) =>
                void runBulkPatch(
                  { category_id: categoryId },
                  t('today.bulkMovedList', { count: selectedIds.length }),
                )
              }
              onDelete={() => void handleBulkDelete()}
            />
          )}

          {openItems.length === 0 ? (
            (() => {
              const clearMsg = getDayClearMessage({ doneCount, cancelCount, hasOnlineDevice });
              const hasDone = doneCount > 0;
              return (
                <div
                  className={cn(
                    'ui-panel flex items-center gap-3 px-4 py-3.5',
                    hasDone && 'bg-[color-mix(in_srgb,var(--success-soft)_38%,var(--surface))]',
                  )}
                >
                  <HorizonDayStamp
                    animate={hasDone}
                    className={cn(
                      'shrink-0',
                      hasDone ? 'size-7 text-[var(--success)]' : 'size-6 text-[var(--muted)]',
                    )}
                  />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-[var(--fg)]">
                      {clearMsg.title}
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--muted)] tabular-nums">
                      {clearMsg.detail}
                    </div>
                  </div>
                </div>
              );
            })()
          ) : (
            <Panel className="overflow-hidden">
              {(() => {
                const plainList = (
                  <div>
                    {openItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      const rowActions = actions(item, () =>
                        bulkMode ? toggleSelect(item.id) : openItem(item.id),
                      );
                      return (
                        <div
                          key={item.id}
                          data-flip-id={item.id}
                          className="flex items-center border-t border-[var(--line-2)] first:border-t-0"
                          onClickCapture={(e) => {
                            if ((e.metaKey || e.ctrlKey || e.shiftKey) && !bulkMode) {
                              e.preventDefault();
                              e.stopPropagation();
                              setBulkMode(true);
                              setSelectedIds([item.id]);
                            } else if (bulkMode && !(e.target instanceof HTMLButtonElement)) {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleSelect(item.id);
                            }
                          }}
                        >
                          {bulkMode && (
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              aria-label={t('today.selectItemAria', { title: item.title })}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelect(item.id);
                              }}
                              className="grid size-10 shrink-0 place-items-center"
                            >
                              <span
                                className={cn(
                                  'grid size-4 place-items-center rounded-[4px] border transition-colors',
                                  checked
                                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                                    : 'border-[var(--line-strong)] bg-[var(--surface)]',
                                )}
                              >
                                {checked && <Check className="size-3 stroke-[3]" />}
                              </span>
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                            <ItemRow
                              {...rowActions}
                              kbdSelected={kbdNav.selectedId === item.id}
                              onToggle={(nextDone) => {
                                flipSnapshotRef.current = captureElementRects(listWrapRef.current);
                                rowActions.onToggle(nextDone);
                              }}
                              onMoveTomorrow={
                                data?.day.key
                                  ? () => {
                                      flipSnapshotRef.current = captureElementRects(
                                        listWrapRef.current,
                                      );
                                      const nextDay = tomorrow(data.day.key);
                                      patchItem.mutate(
                                        { id: item.id, patch: { date: nextDay } },
                                        {
                                          onSuccess: (res) => {
                                            if (res?.undo) {
                                              const back = res.undo;
                                              toast(t('today.movedTomorrow'), {
                                                action: {
                                                  label: t('common.undo'),
                                                  onClick: () => void undo(back, t('common.undone')),
                                                },
                                              });
                                            } else {
                                              toast.success(t('today.movedTomorrow'));
                                            }
                                          },
                                        },
                                      );
                                    }
                                  : undefined
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );

                if (sortKey === 'manual' && !bulkMode && openItems.length > 1) {
                  return (
                    <Suspense fallback={plainList}>
                      <LazyItemList
                        items={openItems}
                        onReorder={(ids) => {
                          flipSnapshotRef.current = captureElementRects(listWrapRef.current);
                          reorder.mutate(ids);
                        }}
                        render={(item) => {
                          const rowActions = actions(item, () => openItem(item.id));
                          return {
                            ...rowActions,
                            kbdSelected: kbdNav.selectedId === item.id,
                            onToggle: (nextDone) => {
                              flipSnapshotRef.current = captureElementRects(listWrapRef.current);
                              rowActions.onToggle(nextDone);
                            },
                            onMoveTomorrow: data?.day.key
                              ? () => {
                                  flipSnapshotRef.current = captureElementRects(
                                    listWrapRef.current,
                                  );
                                  const nextDay = tomorrow(data.day.key);
                                  patchItem.mutate(
                                    { id: item.id, patch: { date: nextDay } },
                                    {
                                      onSuccess: (res) => {
                                        if (res?.undo) {
                                          const back = res.undo;
                                          toast(t('today.movedTomorrow'), {
                                            action: {
                                              label: t('common.undo'),
                                              onClick: () => void undo(back, t('common.undone')),
                                            },
                                          });
                                        } else {
                                          toast.success(t('today.movedTomorrow'));
                                        }
                                      },
                                    },
                                  );
                                }
                              : undefined,
                          };
                        }}
                      />
                    </Suspense>
                  );
                }

                return plainList;
              })()}
            </Panel>
          )}

          {closedItems.length > 0 && (
            <div className="ui-panel overflow-hidden">
              <button
                type="button"
                aria-expanded={closedOpen}
                onClick={() => setClosedOpen((v) => !v)}
                className="flex min-h-9 w-full items-center gap-1.5 px-3.5 py-1.5 text-left text-[12px] font-semibold text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)]/60 hover:text-[var(--fg)]"
              >
                <ChevronRight
                  className={cn(
                    'size-3.5 transition-transform duration-[220ms] ease-[var(--ease-out)]',
                    closedOpen && 'rotate-90',
                  )}
                />
                <span className="tabular-nums">
                  {doneCount > 0 && cancelCount > 0
                    ? t('today.closedBoth', { done: doneCount, cancelled: cancelCount })
                    : cancelCount > 0
                      ? t('today.closedCancelled', { cancelled: cancelCount })
                      : t('today.closedDone', { done: doneCount })}
                </span>
              </button>
              <Collapsible open={closedOpen}>
                  <div className="border-t border-[var(--line-2)]">
                    {closedItems.map((item) => {
                      const rowActions = actions(item, () => openItem(item.id));
                      return (
                        <div
                          key={item.id}
                          data-flip-id={item.id}
                          className="border-t border-[var(--line-2)] first:border-t-0"
                        >
                          <ItemRow
                            {...rowActions}
                            onToggle={(nextDone) => {
                              flipSnapshotRef.current = captureElementRects(listWrapRef.current);
                              rowActions.onToggle(nextDone);
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
              </Collapsible>
            </div>
          )}
        </div>
      )}

      {/* Mobile lightweight paired device status pill */}
      {primaryDevice && (
        <button
          type="button"
          onClick={() => navigate('/settings#board-theme')}
          className="flex min-h-11 items-center justify-between gap-2 rounded-[14px] border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-left text-[12.5px] active:bg-[var(--surface-2)] md:hidden"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                'size-2 shrink-0 rounded-full',
                primaryDevice.online ? 'bg-[var(--success)]' : 'bg-[var(--warning)]',
              )}
            />
            <span className="truncate font-medium text-[var(--fg)]">{primaryDevice.name}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums text-[var(--muted)]">
            {primaryDevice.battery_label && primaryDevice.battery_label !== '—' && (
              <span>{primaryDevice.battery_label}</span>
            )}
            {primaryDevice.climate && primaryDevice.climate !== '—' && (
              <span>{primaryDevice.climate}</span>
            )}
            <ChevronRight className="size-3.5 opacity-60" />
          </span>
        </button>
      )}

      <HabitCheckinSheet
        habit={checkinHabit}
        activeTimers={activeTimers}
        todayKey={data?.day.key}
        open={Boolean(checkinHabit)}
        onOpenChange={(v) => {
          if (!v) setCheckinHabit(null);
        }}
      />
    </div>
  );
}
