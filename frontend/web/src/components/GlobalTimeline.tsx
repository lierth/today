import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CreditCard,
  Crosshair,
  ListTodo,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type {
  AlmanacEvent,
  DayEvent,
  HolidayBreak,
  Subscription,
  TimelinePayload,
  TimelineTaskDay,
} from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys, useDays, useSubscriptions } from '@/lib/queries';
import { formatSubAmount, projectSubscriptionDates } from '@/lib/subscriptions';
import { formatIntlDate } from '@/lib/date';
import { haptic } from '@/lib/haptics';
import { useI18n, type TranslateFn } from '@/lib/i18n';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { TaskListSkeleton } from '@/components/ui/skeleton';
import { InlineAlert } from '@/components/ui/inline-alert';
import { NextHolidayStrip } from '@/components/NextHolidayStrip';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { cn } from '@/lib/utils';

export const DAY_PX = 10;
export const MIN_EVENT_GAP = 60;
const TOP_PAD = 24;
const BOTTOM_PAD = 32;
const AUTO_EXPAND_TOP_PX = 180;
const AUTO_HISTORY_DEPTH = 5;
const FOCUS_VIEWPORT_RATIO = 0.5;
const DOCK_WAVE_RADIUS = 140;
const DOCK_WAVE_STEP_RADIUS = Math.ceil(DOCK_WAVE_RADIUS / DAY_PX) + 1;
const WAVE_POOL_SIZE = DOCK_WAVE_STEP_RADIUS * 2 + 1;
const WAVE_POOL_INDICES = Array.from({ length: WAVE_POOL_SIZE }, (_, i) => i);
const WAVE_WAVELENGTH_PX = 44;
const WAVE_ATTACK_TAU_MS = 68;
const WAVE_DECAY_TAU_MS = 145;
const WAVE_DIR_TAU_MS = 85;
const WAVE_SETTLE_EPSILON = 0.008;
const ROW_EFFECT_RADIUS = 600;

interface RulerMetrics {
  rulerW: number;
  tickOriginX: number;
  maxWaveX2: number;
  endpointX2: number;
  branchX: number;
  cursorDotLeft: number;
  cursorBeamMarginLeft: number;
}

const COMPACT_RULER: RulerMetrics = {
  rulerW: 84,
  tickOriginX: 34,
  maxWaveX2: 64,
  endpointX2: 80,
  branchX: 66,
  cursorDotLeft: 31,
  cursorBeamMarginLeft: 30,
};

const REGULAR_RULER: RulerMetrics = {
  rulerW: 96,
  tickOriginX: 38,
  maxWaveX2: 78,
  endpointX2: 92,
  branchX: 78,
  cursorDotLeft: 35,
  cursorBeamMarginLeft: 34,
};

function useIsCompactRuler(): boolean {
  const [compact, setCompact] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 639px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setCompact(e.matches);
    setCompact(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return compact;
}

interface DayConnectorGroup {
  date: string;
  tickY: number;
  lastLabelY: number;
  isPast: boolean;
  events: PositionedGlobalTimelineEvent[];
}

function connectorStyleProfile(ev: GlobalTimelineEventItem) {
  const isToday = ev.deltaDays === 0;
  const isPast = ev.deltaDays < 0;
  if (isToday) {
    return {
      stroke: 'var(--accent)',
      restOp: 0.72,
      focusOp: 0.96,
      restW: 1.25,
      focusW: 1.5,
      dotR: 2.5,
    };
  }
  const stroke =
    ev.source === 'personal'
      ? 'var(--success)'
      : ev.source === 'subscription'
        ? 'var(--warning)'
        : ev.source === 'task'
          ? ev.allDone
            ? 'var(--success)'
            : 'var(--accent)'
          : isPast
            ? 'var(--line-strong)'
            : 'var(--fg)';
  if (ev.source === 'almanac') {
    return {
      stroke,
      restOp: isPast ? 0.16 : 0.22,
      focusOp: 0.68,
      restW: 1,
      focusW: 1.25,
      dotR: 2,
    };
  }
  return {
    stroke,
    restOp: isPast ? 0.24 : 0.36,
    focusOp: 0.88,
    restW: 1,
    focusW: 1.4,
    dotR: 2,
  };
}

function dayBaseTickLen(date: string, todayKey: string): number {
  if (date === todayKey) return 26;
  if (date.endsWith('-01-01')) return 24;
  if (date.endsWith('-01')) return 18;
  return 7;
}

function findDayIndexAtY(dayY: number[], targetY: number): number {
  const n = dayY.length;
  if (n === 0) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (dayY[mid]! <= targetY) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function findEventRange(
  items: PositionedGlobalTimelineEvent[],
  minY: number,
  maxY: number,
): [number, number] {
  const n = items.length;
  if (n === 0) return [0, -1];
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.labelY < minY) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.labelY <= maxY) lo = mid + 1;
    else hi = mid;
  }
  return [start, lo - 1];
}

function hasMonthNear(markers: Array<{ key: string; y: number }>, targetY: number, tol: number): string | null {
  const n = markers.length;
  if (n === 0) return null;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (markers[mid]!.y < targetY - tol) lo = mid + 1;
    else hi = mid;
  }
  if (lo < n && Math.abs(markers[lo]!.y - targetY) <= tol) return markers[lo]!.key;
  return null;
}

export type GlobalTimelineFilter = 'all' | 'tasks' | 'days' | 'subscriptions';

export interface GlobalTimelineEventItem {
  key: string;
  date: string;
  title: string;
  source: 'almanac' | 'task' | 'personal' | 'subscription';
  kind: 'solar_term' | 'festival' | 'task' | 'countdown' | 'countup' | 'subscription';
  holidayKind?: 'off' | 'work' | '';
  deltaDays: number;
  personalEvent?: DayEvent;
  subscription?: Subscription;
  taskDay?: TimelineTaskDay;
  priceLabel?: string;
  allDone?: boolean;
}

export interface PositionedGlobalTimelineEvent extends GlobalTimelineEventItem {
  tickY: number;
  labelY: number;
}

function parseIsoDayIndex(dateStr: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return Number.NaN;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

function formatDayFromIndex(dayIdx: number): string {
  const dt = new Date(dayIdx * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function projectDateToYear(dateStr: string, targetYear: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const mo = Number(m[2]);
  let day = Number(m[3]);
  if (mo === 2 && day === 29 && !isLeapYear(targetYear)) day = 28;
  return `${targetYear}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatTaskDayTitle(day: TimelineTaskDay, isPast: boolean, t: TranslateFn): string {
  const first = day.items[0];
  const lead = day.top_title?.trim() || first?.title?.trim() || '';
  const total = day.open_count + day.done_count;
  if (total === 1 && first) {
    return first.due_time ? `${first.due_time} ${lead}` : lead;
  }
  if (day.open_count === 0 && day.done_count > 0) {
    return t('timeline.taskDoneSummary', { count: day.done_count, title: lead });
  }
  if (day.done_count > 0 && !isPast) {
    return t('timeline.taskMixedSummary', {
      open: day.open_count,
      done: day.done_count,
      title: lead,
    });
  }
  if (isPast && day.done_count > 0) {
    return t('timeline.taskDoneSummary', { count: day.done_count, title: lead });
  }
  return t('timeline.taskOpenSummary', { count: day.open_count || total, title: lead });
}

export function buildGlobalTimelineEvents(opts: {
  from: string;
  to: string;
  todayKey: string;
  almanacEvents: AlmanacEvent[];
  taskDays: TimelineTaskDay[];
  personalEvents: DayEvent[];
  subscriptions: Subscription[];
  filter: GlobalTimelineFilter;
  t: TranslateFn;
}): GlobalTimelineEventItem[] {
  const {
    from,
    to,
    todayKey,
    almanacEvents,
    taskDays,
    personalEvents,
    subscriptions,
    filter,
    t,
  } = opts;
  const todayIdx = parseIsoDayIndex(todayKey);
  const items: GlobalTimelineEventItem[] = [];

  if (filter === 'all') {
    const seenAlm = new Set<string>();
    for (let i = 0; i < almanacEvents.length; i++) {
      const ev = almanacEvents[i]!;
      if (ev.date < from || ev.date > to) continue;
      const dedupeKey = `${ev.kind}-${ev.date}-${ev.title}`;
      if (seenAlm.has(dedupeKey)) continue;
      seenAlm.add(dedupeKey);
      const idx = parseIsoDayIndex(ev.date);
      if (!Number.isFinite(idx)) continue;
      items.push({
        key: `alm-${dedupeKey}`,
        date: ev.date,
        title: ev.title,
        source: 'almanac',
        kind: ev.kind,
        holidayKind: ev.holiday_kind ?? '',
        deltaDays: Number.isFinite(todayIdx) ? idx - todayIdx : 0,
      });
    }
  }

  if (filter === 'all' || filter === 'tasks') {
    const seenTaskDays = new Set<string>();
    for (const day of taskDays) {
      if (!day.date || day.date < from || day.date > to) continue;
      if (day.open_count === 0 && day.done_count === 0 && day.items.length === 0) continue;
      if (seenTaskDays.has(day.date)) continue;
      seenTaskDays.add(day.date);
      const idx = parseIsoDayIndex(day.date);
      if (!Number.isFinite(idx)) continue;
      const isPast = day.date < todayKey;
      const allDone = day.open_count === 0 && day.done_count > 0;
      items.push({
        key: `task-${day.date}`,
        date: day.date,
        title: formatTaskDayTitle(day, isPast, t),
        source: 'task',
        kind: 'task',
        deltaDays: Number.isFinite(todayIdx) ? idx - todayIdx : 0,
        taskDay: day,
        allDone,
      });
    }
  }

  if (filter === 'all' || filter === 'days') {
    const fromYear = Number(from.slice(0, 4));
    const toYear = Number(to.slice(0, 4));
    const candidateYears: number[] = [];
    if (Number.isFinite(fromYear) && Number.isFinite(toYear) && toYear >= fromYear) {
      for (let y = fromYear; y <= toYear; y++) candidateYears.push(y);
    }
    const seenPersonal = new Set<string>();
    for (const ev of personalEvents) {
      if (ev.kind === 'bucket') continue;
      const baseDate = ev.target_date || ev.next_date || '';
      if (!baseDate) continue;

      if (ev.repeat_rule === 'yearly') {
        for (const y of candidateYears) {
          const projected = projectDateToYear(baseDate, y);
          if (!projected || projected < from || projected > to) continue;
          const dedupeKey = `${ev.id}@${projected}`;
          if (seenPersonal.has(dedupeKey)) continue;
          seenPersonal.add(dedupeKey);
          const idx = parseIsoDayIndex(projected);
          if (!Number.isFinite(idx)) continue;
          items.push({
            key: `per-${dedupeKey}`,
            date: projected,
            title: ev.title,
            source: 'personal',
            kind: ev.kind,
            deltaDays: Number.isFinite(todayIdx) ? idx - todayIdx : ev.days_delta,
            personalEvent: ev,
          });
        }
      } else if (baseDate >= from && baseDate <= to) {
        const dedupeKey = `${ev.id}@${baseDate}`;
        if (seenPersonal.has(dedupeKey)) continue;
        seenPersonal.add(dedupeKey);
        const idx = parseIsoDayIndex(baseDate);
        if (!Number.isFinite(idx)) continue;
        items.push({
          key: `per-${dedupeKey}`,
          date: baseDate,
          title: ev.title,
          source: 'personal',
          kind: ev.kind,
          deltaDays: Number.isFinite(todayIdx) ? idx - todayIdx : ev.days_delta,
          personalEvent: ev,
        });
      }
    }
  }

  if (filter === 'all' || filter === 'subscriptions') {
    for (const sub of subscriptions) {
      if (sub.status !== 'active') continue;
      const dates = projectSubscriptionDates(sub, from, to);
      const priceLabel = formatSubAmount(sub.amount_cents, sub.currency);
      for (const projected of dates) {
        const idx = parseIsoDayIndex(projected);
        if (!Number.isFinite(idx)) continue;
        items.push({
          key: `sub-${sub.id}@${projected}`,
          date: projected,
          title: sub.name,
          source: 'subscription',
          kind: 'subscription',
          deltaDays: Number.isFinite(todayIdx) ? idx - todayIdx : sub.days_delta,
          subscription: sub,
          priceLabel,
        });
      }
    }
  }

  const kindRank = (it: GlobalTimelineEventItem) => {
    if (it.source === 'personal') return 0;
    if (it.source === 'task') return 1;
    if (it.source === 'subscription') return 2;
    if (it.kind === 'festival') return 3;
    return 4;
  };

  items.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const ra = kindRank(a);
    const rb = kindRank(b);
    if (ra !== rb) return ra - rb;
    return a.title.localeCompare(b.title);
  });

  return items;
}

export function layoutGlobalTimelineEvents(
  events: GlobalTimelineEventItem[],
  fromDate: string,
  toDate: string,
  todayKey: string,
  dayPx = DAY_PX,
  minGap = MIN_EVENT_GAP,
): {
  items: PositionedGlobalTimelineEvent[];
  dayY: number[];
  totalHeight: number;
  totalDays: number;
  todayY: number | null;
  fromDayIndex: number;
} {
  const fromDayIndex = parseIsoDayIndex(fromDate);
  const toDayIndex = parseIsoDayIndex(toDate);
  const totalDays =
    Number.isFinite(fromDayIndex) && Number.isFinite(toDayIndex) && toDayIndex >= fromDayIndex
      ? toDayIndex - fromDayIndex + 1
      : 0;

  const buckets: GlobalTimelineEventItem[][] = Array.from({ length: totalDays }, () => []);
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    const idx = parseIsoDayIndex(ev.date);
    if (!Number.isFinite(idx)) continue;
    const rel = idx - fromDayIndex;
    if (rel >= 0 && rel < totalDays) {
      buckets[rel]!.push(ev);
    }
  }

  let cursor = TOP_PAD;
  let lastEventY = -Infinity;
  const dayY = new Array<number>(totalDays);
  const items: PositionedGlobalTimelineEvent[] = [];
  const halfGap = Math.max(dayPx, Math.ceil(minGap / 2 / dayPx) * dayPx);

  for (let i = 0; i < totalDays; i++) {
    const dayEvents = buckets[i]!;
    const k = dayEvents.length;
    if (k === 0) {
      dayY[i] = cursor;
      cursor += dayPx;
    } else {
      if (lastEventY !== -Infinity && cursor < lastEventY + minGap) {
        cursor = lastEventY + minGap;
      }
      const firstY = cursor;
      dayY[i] = firstY;
      for (let m = 0; m < k; m++) {
        const labelY = firstY + m * minGap;
        items.push({ ...dayEvents[m]!, tickY: firstY, labelY });
      }
      lastEventY = firstY + (k - 1) * minGap;
      cursor = lastEventY + halfGap;
    }
  }

  const totalHeight =
    Math.max(cursor, lastEventY === -Infinity ? cursor : lastEventY + halfGap) + BOTTOM_PAD;
  const todayIdx = parseIsoDayIndex(todayKey);
  const todayY =
    Number.isFinite(todayIdx) && todayIdx >= fromDayIndex && todayIdx <= toDayIndex
      ? (dayY[todayIdx - fromDayIndex] ?? null)
      : null;

  return { items, dayY, totalHeight, totalDays, todayY, fromDayIndex };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function formatFullDate(dateStr: string, locale: string, intlLocale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (locale === 'en') {
    return formatIntlDate(
      intlLocale,
      { year: 'numeric', month: 'short', day: 'numeric' },
      new Date(y, mo - 1, d, 12),
    );
  }
  return `${y}年${mo}月${d}日`;
}

export function GlobalTimeline({
  todayKey,
  onOpenTask,
  onOpenDate,
  onOpenDays,
  onOpenSubscriptions,
}: {
  todayKey: string;
  onOpenTask?: (itemId: string) => void;
  onOpenDate?: (date: string) => void;
  onOpenDays?: () => void;
  onOpenSubscriptions?: () => void;
}) {
  const { t, locale, intlLocale } = useI18n();
  const isCompact = useIsCompactRuler();
  const metrics = isCompact ? COMPACT_RULER : REGULAR_RULER;
  const currentYear = Number(todayKey.slice(0, 4)) || new Date().getFullYear();

  const [startYear, setStartYear] = useState<number>(currentYear - 1);
  const [endYear, setEndYear] = useState<number>(currentYear + 1);
  const [activeYear, setActiveYear] = useState<number>(currentYear);
  const [filter, setFilter] = useState<GlobalTimelineFilter>('all');
  const [pendingScrollToday, setPendingScrollToday] = useState<boolean>(true);
  const [pendingJumpYear, setPendingJumpYear] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cursorElRef = useRef<HTMLDivElement | null>(null);
  const cursorBeamElRef = useRef<HTMLSpanElement | null>(null);
  const rowElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const connectorElsRef = useRef<Map<string, SVGGElement>>(new Map());
  const stemElsRef = useRef<Map<string, SVGPathElement>>(new Map());
  const waveLineElsRef = useRef<Array<SVGLineElement | null>>([]);
  const prevFocusYRef = useRef<number | null>(null);
  const prevFrameAtRef = useRef<number>(0);
  const waveEnergyRef = useRef<number>(0);
  const waveSmoothDirRef = useRef<number>(1);
  const wavePhaseRef = useRef<number>(0);
  const lastLayoutHeightRef = useRef<number>(0);
  const activeRowKeysRef = useRef<Set<string>>(new Set());
  const activeConnectorKeysRef = useRef<Set<string>>(new Set());
  const activeStemDatesRef = useRef<Set<string>>(new Set());
  const programmaticScrollUntilRef = useRef<number>(0);
  const instantJumpUntilRef = useRef<number>(0);
  const dateAnchorRef = useRef<{
    date: string;
    lastDayY: number;
    mode: 'prepend' | 'filter';
  } | null>(null);
  const userScrolledRef = useRef<boolean>(false);
  const alignedTodayYRef = useRef<number | null>(null);
  const lastAutoExpandAtRef = useRef<number>(0);
  const initialSettledRef = useRef<boolean>(false);

  const lastDetentKeyRef = useRef<string | null>(null);
  const lastDetentYearRef = useRef<number | null>(null);
  const lastDetentMonthRef = useRef<string | null>(null);
  const lastDetentTodayRef = useRef<boolean>(false);
  const lastHapticAtRef = useRef<number>(0);

  const loadedYears = useMemo(() => {
    const arr: number[] = [];
    for (let y = startYear; y <= endYear; y++) arr.push(y);
    return arr;
  }, [startYear, endYear]);

  // Fetch and cache each year independently so expanding backwards never refetches existing years.
  const yearQueries = useQueries({
    queries: loadedYears.map((y) => {
      const from = `${y}-01-01`;
      const to = `${y}-12-31`;
      return {
        queryKey: keys.timeline(from, to),
        queryFn: () => api.timeline(from, to),
        staleTime: 60_000,
      };
    }),
  });

  const daysQuery = useDays();
  const subsQuery = useSubscriptions();

  const {
    almanacEvents,
    taskDays,
    earliestYear,
    nextHoliday,
    hasAnyData,
    firstError,
    isLoadingYear,
  } = useMemo(() => {
    const alm: AlmanacEvent[] = [];
    const tasks: TimelineTaskDay[] = [];
    let minYear = currentYear;
    let holiday: HolidayBreak | null | undefined = null;
    let loaded = false;
    let err: unknown = null;
    let fetching = false;

    for (const q of yearQueries) {
      if (q.isFetching) fetching = true;
      if (q.error && !err) err = q.error;
      const d = q.data as TimelinePayload | undefined;
      if (!d) continue;
      loaded = true;
      if (d.earliest_year > 0 && d.earliest_year < minYear) minYear = d.earliest_year;
      if (!holiday && d.next_holiday) holiday = d.next_holiday;
      if (d.almanac?.length) alm.push(...d.almanac);
      if (d.task_days?.length) tasks.push(...d.task_days);
    }

    return {
      almanacEvents: alm,
      taskDays: tasks,
      earliestYear: minYear,
      nextHoliday: holiday,
      hasAnyData: loaded,
      firstError: err,
      isLoadingYear: fetching,
    };
  }, [yearQueries, currentYear]);

  const fromDate = `${startYear}-01-01`;
  const toDate = `${endYear}-12-31`;
  const autoFloorYear = Math.min(earliestYear, currentYear - AUTO_HISTORY_DEPTH);

  const yearOptions = useMemo(() => {
    const minOpt = Math.min(earliestYear, startYear);
    const arr: number[] = [];
    for (let y = minOpt; y <= endYear; y++) arr.push(y);
    return arr;
  }, [earliestYear, startYear, endYear]);

  const mergedEvents = useMemo(
    () =>
      buildGlobalTimelineEvents({
        from: fromDate,
        to: toDate,
        todayKey,
        almanacEvents,
        taskDays,
        personalEvents: daysQuery.data?.events ?? [],
        subscriptions: subsQuery.data?.subscriptions ?? [],
        filter,
        t,
      }),
    [
      fromDate,
      toDate,
      todayKey,
      almanacEvents,
      taskDays,
      daysQuery.data?.events,
      subsQuery.data?.subscriptions,
      filter,
      t,
    ],
  );

  const layout = useMemo(
    () => layoutGlobalTimelineEvents(mergedEvents, fromDate, toDate, todayKey),
    [mergedEvents, fromDate, toDate, todayKey],
  );

  const {
    ticks,
    pastSubPath,
    futureSubPath,
    pastNormalPath,
    futureNormalPath,
    monthStartPath,
    yearStartPath,
    todayTick,
    markerLabels,
    yearBoundaryY,
    monthMarkers,
  } = useMemo(() => {
    const list: Array<{
      y: number;
      date: string;
      isSubTick: boolean;
      isToday: boolean;
      isPast: boolean;
      isMonthStart: boolean;
      isYearStart: boolean;
      baseLen: number;
      baseStroke: string;
      baseWidth: number;
      baseOpacity: number;
    }> = [];
    const pastSubParts: string[] = [];
    const futureSubParts: string[] = [];
    const pastParts: string[] = [];
    const futureParts: string[] = [];
    const monthParts: string[] = [];
    const yearParts: string[] = [];
    const labels: Array<{ key: string; y: number; text: string; isYear: boolean }> = [];
    let todayTk: { y: number; baseLen: number } | null = null;
    const boundaries = new Map<number, number>();
    const months: Array<{ key: string; y: number }> = [];
    for (let i = 0; i < layout.totalDays; i++) {
      const date = formatDayFromIndex(layout.fromDayIndex + i);
      const yPos = layout.dayY[i]!;
      const isToday = date === todayKey;
      const isPast = date < todayKey;
      const isYearStart = date.endsWith('-01-01');
      const isMonthStart = date.endsWith('-01');
      const yNum = Number(date.slice(0, 4));
      if (isYearStart) boundaries.set(yNum, yPos);
      else if (isMonthStart) months.push({ key: date.slice(0, 7), y: yPos });

      if (isYearStart) {
        labels.push({ key: date, y: yPos, text: String(yNum), isYear: true });
      } else if (isMonthStart) {
        const mo = Number(date.slice(5, 7));
        labels.push({
          key: date,
          y: yPos,
          text:
            locale === 'en'
              ? formatIntlDate(intlLocale, { month: 'short' }, new Date(yNum, mo - 1, 1, 12))
              : t('days.timelineMonth', { month: mo }),
          isYear: false,
        });
      }
      const baseLen = dayBaseTickLen(date, todayKey);
      const baseStroke = isToday
        ? 'var(--accent)'
        : isYearStart
          ? 'var(--fg)'
          : isMonthStart
            ? 'var(--fg-2)'
            : 'var(--line-strong)';
      const baseWidth = isToday ? 2 : isYearStart ? 1.5 : 1;
      const baseOpacity = isToday
        ? 1
        : isYearStart
          ? 0.85
          : isMonthStart
            ? 0.65
            : isPast
              ? 0.35
              : 0.52;
      const seg = `M${metrics.tickOriginX} ${yPos}h${baseLen}`;
      if (isToday) {
        todayTk = { y: yPos, baseLen };
      } else if (isYearStart) {
        yearParts.push(seg);
      } else if (isMonthStart) {
        monthParts.push(seg);
      } else if (isPast) {
        pastParts.push(seg);
      } else {
        futureParts.push(seg);
      }
      list.push({
        y: yPos,
        date,
        isSubTick: false,
        isToday,
        isPast,
        isMonthStart,
        isYearStart,
        baseLen,
        baseStroke,
        baseWidth,
        baseOpacity,
      });

      const nextY = i + 1 < layout.totalDays ? layout.dayY[i + 1]! : yPos;
      if (nextY - yPos >= 20) {
        const subOp = isPast ? 0.16 : 0.24;
        for (let sy = yPos + DAY_PX; sy < nextY; sy += DAY_PX) {
          const subSeg = `M${metrics.tickOriginX} ${sy}h3`;
          if (isPast) pastSubParts.push(subSeg);
          else futureSubParts.push(subSeg);
          list.push({
            y: sy,
            date,
            isSubTick: true,
            isToday: false,
            isPast,
            isMonthStart: false,
            isYearStart: false,
            baseLen: 3,
            baseStroke: 'var(--line-strong)',
            baseWidth: 1,
            baseOpacity: subOp,
          });
        }
      }
    }
    return {
      ticks: list,
      pastSubPath: pastSubParts.join(''),
      futureSubPath: futureSubParts.join(''),
      pastNormalPath: pastParts.join(''),
      futureNormalPath: futureParts.join(''),
      monthStartPath: monthParts.join(''),
      yearStartPath: yearParts.join(''),
      todayTick: todayTk,
      markerLabels: labels,
      yearBoundaryY: boundaries,
      monthMarkers: months,
    };
  }, [
    layout.fromDayIndex,
    layout.totalDays,
    layout.dayY,
    todayKey,
    locale,
    intlLocale,
    t,
    metrics.tickOriginX,
  ]);

  const dayConnectorGroups = useMemo<DayConnectorGroup[]>(() => {
    const groups: DayConnectorGroup[] = [];
    for (let i = 0; i < layout.items.length; i++) {
      const ev = layout.items[i]!;
      const prev = groups[groups.length - 1];
      if (prev && prev.date === ev.date) {
        prev.events.push(ev);
        prev.lastLabelY = ev.labelY;
      } else {
        groups.push({
          date: ev.date,
          tickY: ev.tickY,
          lastLabelY: ev.labelY,
          isPast: ev.deltaDays < 0,
          events: [ev],
        });
      }
    }
    return groups;
  }, [layout.items]);

  const captureViewportDateAnchor = useCallback((mode: 'prepend' | 'filter') => {
    const el = containerRef.current;
    if (!el || layout.dayY.length === 0) return;
    const rect = el.getBoundingClientRect();
    const targetY = window.innerHeight * FOCUS_VIEWPORT_RATIO - rect.top;
    const idx = findDayIndexAtY(layout.dayY, targetY);
    if (idx < 0) return;
    const date = formatDayFromIndex(layout.fromDayIndex + idx);
    const lastDayY = layout.dayY[idx]!;
    dateAnchorRef.current = { date, lastDayY, mode };
  }, [layout.dayY, layout.fromDayIndex]);

  const extendEarlierYear = useCallback(
    (targetYear?: number) => {
      const nextStart = targetYear !== undefined ? Math.min(startYear - 1, targetYear) : startYear - 1;
      if (nextStart >= startYear) return;
      userScrolledRef.current = true;
      for (let i = 0; i < WAVE_POOL_SIZE; i++) {
        waveLineElsRef.current[i]?.setAttribute('visibility', 'hidden');
      }
      if (targetYear === undefined) {
        captureViewportDateAnchor('prepend');
      }
      const now = Date.now();
      programmaticScrollUntilRef.current = now + 260;
      instantJumpUntilRef.current = now + 150;
      setStartYear(nextStart);
    },
    [startYear, captureViewportDateAnchor],
  );

  const extendLaterYear = useCallback(() => {
    userScrolledRef.current = true;
    setEndYear((prev) => prev + 1);
  }, []);

  // Pure layout-delta scroll compensation across both empty-year mount and async data arrival.
  useLayoutEffect(() => {
    const anchor = dateAnchorRef.current;
    if (!anchor) return;
    const idx = parseIsoDayIndex(anchor.date) - layout.fromDayIndex;
    if (idx >= 0 && idx < layout.dayY.length) {
      const nextDayY = layout.dayY[idx]!;
      const delta = nextDayY - anchor.lastDayY;
      anchor.lastDayY = nextDayY;
      if (Math.abs(delta) > 0.5) {
        const now = Date.now();
        instantJumpUntilRef.current = now + 150;
        programmaticScrollUntilRef.current = Math.max(
          programmaticScrollUntilRef.current,
          now + 180,
        );
        window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: 'auto' });
      }
    }
    if (anchor.mode === 'filter' || !isLoadingYear) {
      dateAnchorRef.current = null;
    }
  }, [layout.dayY, layout.fromDayIndex, startYear, isLoadingYear]);

  const scrollToToday = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (layout.todayY === null || !containerRef.current) return;
      const now = Date.now();
      programmaticScrollUntilRef.current = now + (behavior === 'smooth' ? 900 : 150);
      if (behavior === 'auto') {
        instantJumpUntilRef.current = now + 150;
      }
      const rect = containerRef.current.getBoundingClientRect();
      const targetTop =
        window.scrollY + rect.top + layout.todayY - window.innerHeight * FOCUS_VIEWPORT_RATIO;
      window.scrollTo({ top: Math.max(0, targetTop), behavior });
    },
    [layout.todayY],
  );

  const handleSelectYear = useCallback(
    (nextYear: number) => {
      userScrolledRef.current = true;
      haptic('light');
      setActiveYear(nextYear);
      if (nextYear === currentYear && layout.todayY !== null) {
        scrollToToday('smooth');
        return;
      }
      if (nextYear < startYear) {
        setPendingJumpYear(nextYear);
        extendEarlierYear(nextYear);
        return;
      }
      if (nextYear > endYear) {
        setPendingJumpYear(nextYear);
        setEndYear(nextYear);
        return;
      }
      const boundaryY = yearBoundaryY.get(nextYear);
      if (boundaryY !== undefined && containerRef.current) {
        programmaticScrollUntilRef.current = Date.now() + 900;
        const rect = containerRef.current.getBoundingClientRect();
        const targetTop =
          window.scrollY + rect.top + boundaryY - window.innerHeight * FOCUS_VIEWPORT_RATIO;
        window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      }
    },
    [currentYear, endYear, extendEarlierYear, layout.todayY, scrollToToday, startYear, yearBoundaryY],
  );

  // Fulfill deferred jump once newly requested year boundary is mounted.
  useLayoutEffect(() => {
    if (pendingJumpYear === null) return;
    const boundaryY = yearBoundaryY.get(pendingJumpYear);
    if (boundaryY === undefined || !containerRef.current) return;
    programmaticScrollUntilRef.current = Date.now() + 900;
    const rect = containerRef.current.getBoundingClientRect();
    const targetTop =
      window.scrollY + rect.top + boundaryY - window.innerHeight * FOCUS_VIEWPORT_RATIO;
    window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    setPendingJumpYear(null);
  }, [pendingJumpYear, yearBoundaryY]);

  useLayoutEffect(() => {
    if (!hasAnyData || layout.todayY === null) return;
    if (pendingScrollToday) {
      setActiveYear(currentYear);
      document.documentElement.dataset['routeScrollManaged'] = '/plan';
      alignedTodayYRef.current = layout.todayY;
      scrollToToday('auto');
      setPendingScrollToday(false);
      initialSettledRef.current = true;
      return;
    }
    if (
      initialSettledRef.current &&
      !userScrolledRef.current &&
      !dateAnchorRef.current &&
      alignedTodayYRef.current !== null &&
      alignedTodayYRef.current !== layout.todayY
    ) {
      alignedTodayYRef.current = layout.todayY;
      scrollToToday('auto');
    }
  }, [pendingScrollToday, hasAnyData, layout.todayY, scrollToToday, currentYear]);

  const checkHapticDetent = useCallback(
    (focusY: number) => {
      const now = Date.now();
      if (now < programmaticScrollUntilRef.current || prefersReducedMotion()) return;

      const probeY = focusY + 24;
      let resolvedYear = loadedYears[0] ?? currentYear;
      for (const y of loadedYears) {
        const yPos = yearBoundaryY.get(y);
        if (yPos !== undefined && yPos <= probeY) resolvedYear = y;
      }

      const nearToday = layout.todayY !== null && Math.abs(focusY - layout.todayY) <= 14;
      let bestKey: string | null = null;
      let bestDist = Infinity;
      const [evStart, evEnd] = findEventRange(layout.items, focusY - 40, focusY + 40);
      for (let i = evStart; i <= evEnd; i++) {
        const ev = layout.items[i]!;
        const dist = Math.abs(ev.labelY - focusY);
        if (dist <= 40 && dist < bestDist) {
          bestDist = dist;
          bestKey = ev.key;
        }
      }
      const nearMonthKey = hasMonthNear(monthMarkers, focusY, 10);

      if (lastDetentYearRef.current === null) {
        lastDetentYearRef.current = resolvedYear;
        lastDetentTodayRef.current = nearToday;
        lastDetentKeyRef.current = bestKey;
        lastDetentMonthRef.current = nearMonthKey;
        return;
      }

      if (nearToday && !lastDetentTodayRef.current) {
        lastDetentTodayRef.current = true;
        if (now - lastHapticAtRef.current >= 120) {
          haptic('medium');
          lastHapticAtRef.current = now;
        }
      } else {
        lastDetentTodayRef.current = nearToday;
      }

      if (resolvedYear !== lastDetentYearRef.current) {
        lastDetentYearRef.current = resolvedYear;
        if (now - lastHapticAtRef.current >= 120) {
          haptic('medium');
          lastHapticAtRef.current = now;
        }
      }

      if (bestKey !== lastDetentKeyRef.current) {
        lastDetentKeyRef.current = bestKey;
        if (bestKey !== null && now - lastHapticAtRef.current >= 65) {
          haptic('light');
          lastHapticAtRef.current = now;
        }
      } else if (nearMonthKey !== lastDetentMonthRef.current) {
        lastDetentMonthRef.current = nearMonthKey;
        if (nearMonthKey !== null && bestKey === null && now - lastHapticAtRef.current >= 80) {
          haptic('light');
          lastHapticAtRef.current = now;
        }
      }
    },
    [loadedYears, currentYear, yearBoundaryY, layout.todayY, layout.items, monthMarkers],
  );

  // Zero React re-renders per scroll frame: 31-line pure tick-line traveling wave + beam breathing.
  useLayoutEffect(() => {
    if (layout.items.length === 0 && yearBoundaryY.size === 0) return;
    let rafId = 0;
    let pendingScroll = false;

    const hideWavePool = (fromSlot = 0) => {
      for (let s = fromSlot; s < WAVE_POOL_SIZE; s++) {
        waveLineElsRef.current[s]?.setAttribute('visibility', 'hidden');
      }
    };

    const updateCursorBeam = (energy: number) => {
      const beam = cursorBeamElRef.current;
      if (!beam) return;
      const scaleX = 0.72 + 0.36 * energy;
      const opacity = 0.65 + 0.35 * energy;
      beam.style.transform = `translateY(-50%) scaleX(${scaleX.toFixed(3)})`;
      beam.style.opacity = opacity.toFixed(3);
    };

    const drawWavePool = (focusY: number, energy: number, phase: number, smoothDir: number) => {
      const centerIdx = Math.max(
        0,
        Math.min(ticks.length - 1, Math.round((focusY - TOP_PAD) / DAY_PX)),
      );
      const start = Math.max(0, centerIdx - DOCK_WAVE_STEP_RADIUS);
      const end = Math.min(ticks.length - 1, centerIdx + DOCK_WAVE_STEP_RADIUS);
      const baseRadius = 56 + 58 * energy;
      const absDir = Math.abs(smoothDir);
      let slot = 0;
      for (let i = start; i <= end && slot < WAVE_POOL_SIZE; i++) {
        const tk = ticks[i];
        const line = waveLineElsRef.current[slot];
        if (!tk || !line) continue;
        const signedDist = tk.y - focusY;
        const isWake = signedDist * smoothDir < 0;
        const sideRadius =
          baseRadius * (isWake ? 1 + 0.22 * absDir * energy : 1 - 0.22 * absDir * energy);
        const shiftedDist = signedDist + 10 * energy * smoothDir;
        const u = Math.min(1, Math.abs(shiftedDist) / Math.max(1, sideRadius));
        if (u >= 1) continue;
        const bell = Math.pow(0.5 * (1 + Math.cos(Math.PI * u)), 1.45);
        const absDist = Math.abs(signedDist);
        const waveVal =
          0.5 +
          0.5 * Math.sin((absDist * 2 * Math.PI) / WAVE_WAVELENGTH_PX - (isWake ? phase : phase * 0.65));
        const rippleEnv = Math.sin(Math.PI * u) * (0.45 + 0.55 * (1 - u));
        const sideGain = (isWake ? 1.25 : 0.72) * (tk.isSubTick ? 0.78 : 1);
        const restExtra = tk.isSubTick
          ? 5
          : tk.isToday || tk.isYearStart
            ? 7
            : tk.isMonthStart
              ? 9
              : 11;
        const motionExtra = tk.isSubTick
          ? 10
          : tk.isToday || tk.isYearStart
            ? 8
            : tk.isMonthStart
              ? 10
              : 14;
        const waveExtra = energy * sideGain * rippleEnv * (waveVal * 15 - 3);
        const extra = Math.max(0, (restExtra + motionExtra * energy) * bell + waveExtra);
        const x2 = Math.min(metrics.maxWaveX2, metrics.tickOriginX + tk.baseLen + extra);
        const glow = bell * (0.85 + 0.25 * energy) + 0.42 * energy * sideGain * rippleEnv * waveVal;
        const strokeWidth =
          tk.baseWidth + (0.9 + 0.75 * energy) * bell + 0.65 * energy * rippleEnv * waveVal;
        const strokeOpacity = Math.min(
          1,
          tk.baseOpacity + (1 - tk.baseOpacity) * Math.min(1, glow * 1.15),
        );
        const accentThreshold = tk.isSubTick ? 0.64 : 0.56;
        line.setAttribute('y1', String(tk.y));
        line.setAttribute('y2', String(tk.y));
        line.setAttribute('x2', x2.toFixed(1));
        line.setAttribute('stroke-width', strokeWidth.toFixed(2));
        line.setAttribute('stroke-opacity', strokeOpacity.toFixed(3));
        line.setAttribute('stroke', glow > accentThreshold ? 'var(--accent)' : tk.baseStroke);
        line.setAttribute('visibility', 'visible');
        slot += 1;
      }
      hideWavePool(slot);
    };

    const setFarRow = (rowEl: HTMLButtonElement) => {
      if (rowEl.dataset['far'] !== '1') {
        rowEl.style.transform = 'translate3d(0, 0, 0) scale3d(0.95, 0.95, 1)';
        rowEl.style.opacity = '0.56';
        rowEl.dataset['far'] = '1';
      }
      delete rowEl.dataset['focused'];
    };

    if (lastLayoutHeightRef.current !== layout.totalHeight) {
      lastLayoutHeightRef.current = layout.totalHeight;
      prevFocusYRef.current = null;
      waveEnergyRef.current = 0;
    }

    const updateScrollMotion = () => {
      rafId = 0;
      const fromScrollEvent = pendingScroll;
      pendingScroll = false;

      const el = containerRef.current;
      if (!el) return;
      const now = Date.now();
      const focusY = window.innerHeight * FOCUS_VIEWPORT_RATIO - el.getBoundingClientRect().top;
      const clampedFocusY = Math.max(TOP_PAD, Math.min(layout.totalHeight - BOTTOM_PAD, focusY));

      if (cursorElRef.current) {
        cursorElRef.current.style.transform = `translate3d(0, ${clampedFocusY.toFixed(1)}px, 0)`;
      }

      const reduced = prefersReducedMotion();
      if (reduced || ticks.length === 0) {
        hideWavePool(0);
        waveEnergyRef.current = 0;
        updateCursorBeam(0);
        prevFocusYRef.current = clampedFocusY;
        prevFrameAtRef.current = now;
      } else {
        const rawDt = prevFrameAtRef.current > 0 ? now - prevFrameAtRef.current : 16;
        const longPause = prevFrameAtRef.current === 0 || rawDt > 140;
        const dt = longPause ? 16 : Math.max(4, Math.min(48, rawDt));
        prevFrameAtRef.current = now;

        const isInitialFrame = prevFocusYRef.current === null;
        const dy = isInitialFrame ? 0 : clampedFocusY - prevFocusYRef.current!;
        prevFocusYRef.current = clampedFocusY;

        const clampedDy = Math.max(-120, Math.min(120, dy));
        const rawSpeed = Math.abs(clampedDy) / dt;
        const isProgrammatic = now < programmaticScrollUntilRef.current;
        const isInstantJump = now < instantJumpUntilRef.current;
        const isTeleport = isInitialFrame || isInstantJump || (isProgrammatic && Math.abs(dy) > 260);

        const targetEnergy =
          fromScrollEvent && !isTeleport
            ? rawSpeed <= 0.02
              ? 0
              : 1 - Math.exp(-(rawSpeed - 0.02) / 0.3)
            : 0;
        const tau = targetEnergy > waveEnergyRef.current ? WAVE_ATTACK_TAU_MS : WAVE_DECAY_TAU_MS;
        const alpha = 1 - Math.exp(-dt / tau);
        waveEnergyRef.current += (targetEnergy - waveEnergyRef.current) * alpha;

        if (fromScrollEvent && !isTeleport && Math.abs(clampedDy) > 0.5) {
          const targetDir = clampedDy > 0 ? 1 : -1;
          const dirAlpha = 1 - Math.exp(-dt / WAVE_DIR_TAU_MS);
          waveSmoothDirRef.current += (targetDir - waveSmoothDirRef.current) * dirAlpha;
        }

        const scrollPhaseStep = fromScrollEvent && !isTeleport ? Math.abs(clampedDy) * 0.095 : 0;
        const driftPhaseStep = dt * 0.0085 * waveEnergyRef.current;
        wavePhaseRef.current =
          (wavePhaseRef.current + scrollPhaseStep + driftPhaseStep) % (Math.PI * 2);

        if (waveEnergyRef.current < WAVE_SETTLE_EPSILON) {
          waveEnergyRef.current = 0;
          drawWavePool(focusY, 0, wavePhaseRef.current, waveSmoothDirRef.current);
          updateCursorBeam(0);
        } else {
          drawWavePool(focusY, waveEnergyRef.current, wavePhaseRef.current, waveSmoothDirRef.current);
          updateCursorBeam(waveEnergyRef.current);
          rafId = window.requestAnimationFrame(updateScrollMotion);
        }
      }

      const prevActive = activeRowKeysRef.current;
      const prevConnectors = activeConnectorKeysRef.current;
      const prevStems = activeStemDatesRef.current;
      if (reduced) {
        for (const ev of layout.items) {
          const rowEl = rowElsRef.current.get(ev.key);
          if (rowEl) {
            rowEl.style.transform = '';
            rowEl.style.opacity = '';
            delete rowEl.dataset['focused'];
            delete rowEl.dataset['far'];
          }
          const connEl = connectorElsRef.current.get(ev.key);
          if (connEl) {
            const prof = connectorStyleProfile(ev);
            connEl.style.opacity = String(Math.min(1, prof.restOp + 0.1));
            const pathEl = connEl.querySelector('path');
            pathEl?.setAttribute('stroke-width', String(prof.restW));
          }
        }
        for (const stemEl of stemElsRef.current.values()) {
          stemEl.setAttribute('stroke-opacity', '0.42');
          stemEl.setAttribute('stroke-width', '1');
        }
        prevActive.clear();
        prevConnectors.clear();
        prevStems.clear();
      } else {
        const nextActive = new Set<string>();
        const nextConnectors = new Set<string>();
        const stemMaxBell = new Map<string, number>();
        const [evStart, evEnd] = findEventRange(
          layout.items,
          focusY - ROW_EFFECT_RADIUS,
          focusY + ROW_EFFECT_RADIUS,
        );
        let bestKey: string | null = null;
        let bestDist = Infinity;
        for (let i = evStart; i <= evEnd; i++) {
          const ev = layout.items[i]!;
          const dist = Math.abs(ev.labelY - focusY);
          if (dist <= 40 && dist < bestDist) {
            bestDist = dist;
            bestKey = ev.key;
          }
          const u = Math.min(1, dist / 220);
          const bell = Math.pow(0.5 * (1 + Math.cos(Math.PI * u)), 1.4);

          const rowEl = rowElsRef.current.get(ev.key);
          if (rowEl) {
            nextActive.add(ev.key);
            const scale = 0.95 + 0.095 * bell;
            const shiftX = 9 * bell;
            const opacity = 0.56 + 0.44 * bell;
            rowEl.style.transform = `translate3d(${shiftX.toFixed(1)}px, 0, 0) scale3d(${scale.toFixed(4)}, ${scale.toFixed(4)}, 1)`;
            rowEl.style.opacity = opacity.toFixed(3);
            delete rowEl.dataset['far'];
            if (ev.key === bestKey) {
              rowEl.dataset['focused'] = 'true';
            } else {
              delete rowEl.dataset['focused'];
            }
          }

          const connEl = connectorElsRef.current.get(ev.key);
          if (connEl) {
            nextConnectors.add(ev.key);
            const prof = connectorStyleProfile(ev);
            const connOp = prof.restOp + (prof.focusOp - prof.restOp) * bell;
            const connW = prof.restW + (prof.focusW - prof.restW) * bell;
            connEl.style.opacity = connOp.toFixed(3);
            const pathEl = connEl.querySelector('path');
            pathEl?.setAttribute('stroke-width', connW.toFixed(2));
          }

          const curMax = stemMaxBell.get(ev.date) ?? 0;
          if (bell > curMax) stemMaxBell.set(ev.date, bell);
        }
        if (bestKey !== null) {
          for (const k of nextActive) {
            if (k === bestKey) continue;
            const rowEl = rowElsRef.current.get(k);
            if (rowEl && rowEl.dataset['focused']) delete rowEl.dataset['focused'];
          }
        }
        for (const k of prevActive) {
          if (nextActive.has(k)) continue;
          const rowEl = rowElsRef.current.get(k);
          if (rowEl) setFarRow(rowEl);
        }
        for (const k of prevConnectors) {
          if (nextConnectors.has(k)) continue;
          const connEl = connectorElsRef.current.get(k);
          if (connEl) {
            connEl.style.opacity = connEl.dataset['restOp'] ?? '0.24';
            const pathEl = connEl.querySelector('path');
            pathEl?.setAttribute('stroke-width', connEl.dataset['restW'] ?? '1');
          }
        }
        const nextStems = new Set<string>();
        for (const [date, maxBell] of stemMaxBell) {
          const stemEl = stemElsRef.current.get(date);
          if (!stemEl) continue;
          nextStems.add(date);
          const stemOp = 0.32 + (0.72 - 0.32) * maxBell;
          const stemW = 1 + 0.25 * maxBell;
          stemEl.setAttribute('stroke-opacity', stemOp.toFixed(3));
          stemEl.setAttribute('stroke-width', stemW.toFixed(2));
        }
        for (const d of prevStems) {
          if (nextStems.has(d)) continue;
          const stemEl = stemElsRef.current.get(d);
          if (stemEl) {
            stemEl.setAttribute('stroke-opacity', '0.32');
            stemEl.setAttribute('stroke-width', '1');
          }
        }
        activeRowKeysRef.current = nextActive;
        activeConnectorKeysRef.current = nextConnectors;
        activeStemDatesRef.current = nextStems;
      }

      if (now >= programmaticScrollUntilRef.current) {
        const probeY = focusY + 24;
        let resolved = loadedYears[0] ?? currentYear;
        for (const y of loadedYears) {
          const yPos = yearBoundaryY.get(y);
          if (yPos !== undefined && yPos <= probeY) resolved = y;
        }
        setActiveYear((prev) => (prev === resolved ? prev : resolved));
        checkHapticDetent(focusY);

        if (
          initialSettledRef.current &&
          !isLoadingYear &&
          window.scrollY < AUTO_EXPAND_TOP_PX &&
          startYear > autoFloorYear &&
          now - lastAutoExpandAtRef.current > 600
        ) {
          lastAutoExpandAtRef.current = now;
          extendEarlierYear();
        }
      }
    };

    const onScroll = () => {
      const now = Date.now();
      if (now >= programmaticScrollUntilRef.current && now >= instantJumpUntilRef.current) {
        userScrolledRef.current = true;
      }
      pendingScroll = true;
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateScrollMotion);
    };

    const onTouchMove = () => {
      userScrolledRef.current = true;
      if (Date.now() < programmaticScrollUntilRef.current || prefersReducedMotion()) return;
      const el = containerRef.current;
      if (!el) return;
      const focusY = window.innerHeight * FOCUS_VIEWPORT_RATIO - el.getBoundingClientRect().top;
      checkHapticDetent(focusY);
    };

    updateScrollMotion();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('touchmove', onTouchMove);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [
    layout.items,
    layout.totalHeight,
    ticks,
    yearBoundaryY,
    loadedYears,
    currentYear,
    checkHapticDetent,
    isLoadingYear,
    startYear,
    autoFloorYear,
    extendEarlierYear,
    metrics.maxWaveX2,
    metrics.tickOriginX,
  ]);

  const handleRowClick = (ev: GlobalTimelineEventItem) => {
    if (ev.source === 'task' && ev.taskDay) {
      if (ev.taskDay.items.length === 1 && ev.taskDay.items[0]) {
        onOpenTask?.(ev.taskDay.items[0].id);
      } else {
        onOpenDate?.(ev.date);
      }
      return;
    }
    if (ev.source === 'subscription') {
      onOpenSubscriptions?.();
      return;
    }
    if (ev.source === 'personal') {
      onOpenDays?.();
      return;
    }
    onOpenDate?.(ev.date);
  };

  const handleFilterChange = (next: GlobalTimelineFilter) => {
    if (next === filter) return;
    userScrolledRef.current = true;
    captureViewportDateAnchor('filter');
    const now = Date.now();
    programmaticScrollUntilRef.current = now + 220;
    instantJumpUntilRef.current = now + 150;
    setFilter(next);
  };

  const emptyState =
    layout.items.length === 0
      ? filter === 'tasks'
        ? {
            icon: <ListTodo className="size-4" aria-hidden="true" />,
            badgeClass: 'bg-[var(--accent-soft)] text-[var(--accent)]',
            title: t('timeline.emptyTasks'),
          }
        : filter === 'days'
          ? {
              icon: <Sparkles className="size-4" aria-hidden="true" />,
              badgeClass: 'bg-[var(--success-soft)] text-[var(--success)]',
              title: t('timeline.emptyDays'),
            }
          : filter === 'subscriptions'
            ? {
                icon: <CreditCard className="size-4" aria-hidden="true" />,
                badgeClass: 'bg-[var(--warning-soft)] text-[var(--warning)]',
                title: t('timeline.emptySubs'),
              }
            : {
                icon: <CalendarDays className="size-4" aria-hidden="true" />,
                badgeClass: 'bg-[var(--surface-2)] text-[var(--muted)]',
                title: t('timeline.emptyAll'),
              }
      : null;

  return (
    <div className="space-y-3">
      <NextHolidayStrip holiday={nextHoliday} />

      <div>
        <div className="sticky top-[calc(var(--mobile-top-offset)+var(--plan-bar-h,0px))] z-10 -mx-1 bg-[var(--bg)] px-1 pt-2 md:top-[calc(var(--desktop-top-offset)+var(--plan-bar-h,0px))] md:pt-2.5">
          <div className="relative flex flex-wrap items-center justify-between gap-2 rounded-t-[var(--radius-surface)] border border-[var(--line)] border-b-[var(--line-2)] bg-[var(--surface)] px-3 py-2.5 md:flex-nowrap md:px-4">
            <div className="order-1 shrink-0">
              <Select value={String(activeYear)} onValueChange={(v) => handleSelectYear(Number(v))}>
                <SelectTrigger
                  aria-label={t('days.timelineYearAria')}
                  className="h-8 w-auto min-w-[104px] shrink-0 whitespace-nowrap text-[12.5px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {yearOptions.map((y) => (
                    <SelectItem key={y} value={String(y)}>
                      {t('days.timelineYear', { year: y })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="order-3 w-full md:order-2 md:w-auto">
              <SegmentedTabs<GlobalTimelineFilter>
                ariaLabel={t('days.timelineFilterAria')}
                value={filter}
                onChange={handleFilterChange}
                fullWidth
                className="min-h-8 md:min-h-8 md:w-auto"
                options={[
                  { value: 'all', label: t('timeline.filterAll') },
                  { value: 'tasks', label: t('timeline.filterTasks') },
                  { value: 'days', label: t('timeline.filterDays') },
                  { value: 'subscriptions', label: t('timeline.filterSubs') },
                ]}
              />
            </div>

            <button
              type="button"
              onClick={() => handleSelectYear(currentYear)}
              className="order-2 inline-flex h-8 shrink-0 items-center gap-1 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--fg-2)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--fg)] active:scale-[0.97] md:order-3 md:ml-auto"
            >
              <Crosshair className="size-3.5 text-[var(--accent)]" />
              <span>{t('days.timelineToday')}</span>
            </button>

            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-full h-3 bg-gradient-to-b from-[color-mix(in_srgb,var(--surface)_90%,transparent)] to-transparent"
            />
          </div>
        </div>

        <div className="relative z-0 overflow-x-clip rounded-b-[var(--radius-surface)] border-x border-b border-[var(--line)] bg-[var(--surface)] px-2 py-3 sm:px-4">
          {!hasAnyData && isLoadingYear ? (
            <TaskListSkeleton rows={6} />
          ) : firstError && !hasAnyData ? (
            <InlineAlert>{formatUserError(firstError)}</InlineAlert>
          ) : (
            <>
              <div className="mb-2 flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={isLoadingYear}
              onClick={() => extendEarlierYear()}
              className="text-[var(--muted)] hover:text-[var(--fg)]"
            >
              {isLoadingYear ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <ArrowUp className="size-3" />
              )}
              {t('timeline.loadEarlier', { year: startYear - 1 })}
            </Button>
          </div>

          <div
            ref={containerRef}
            data-testid="global-timeline-ruler"
            className="relative w-full"
            style={{ height: `${layout.totalHeight}px` }}
          >
            {emptyState && (
              <div
                className="pointer-events-none absolute inset-y-0 right-0 pr-3 pl-3 sm:pl-4"
                style={{ left: `${metrics.rulerW}px` }}
              >
                <div className="pointer-events-auto sticky top-[max(50vh,calc(var(--mobile-top-offset)+var(--plan-bar-h,0px)+132px))] flex -translate-y-1/2 items-center gap-3 md:top-[max(50vh,calc(var(--desktop-top-offset)+var(--plan-bar-h,0px)+104px))]">
                  <span
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-[9px]',
                      emptyState.badgeClass,
                    )}
                  >
                    {emptyState.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium leading-snug text-[var(--fg-2)]">
                      {emptyState.title}
                    </p>
                  </div>
                </div>
              </div>
            )}
            <svg
                aria-hidden="true"
                width={metrics.rulerW}
                height={layout.totalHeight}
                className="pointer-events-none absolute top-0 left-0 select-none"
              >
                {pastSubPath && (
                  <path
                    d={pastSubPath}
                    fill="none"
                    stroke="var(--line-strong)"
                    strokeWidth={1}
                    strokeOpacity={0.16}
                  />
                )}
                {futureSubPath && (
                  <path
                    d={futureSubPath}
                    fill="none"
                    stroke="var(--line-strong)"
                    strokeWidth={1}
                    strokeOpacity={0.24}
                  />
                )}
                {pastNormalPath && (
                  <path
                    d={pastNormalPath}
                    fill="none"
                    stroke="var(--line-strong)"
                    strokeWidth={1}
                    strokeOpacity={0.35}
                  />
                )}
                {futureNormalPath && (
                  <path
                    d={futureNormalPath}
                    fill="none"
                    stroke="var(--line-strong)"
                    strokeWidth={1}
                    strokeOpacity={0.52}
                  />
                )}
                {monthStartPath && (
                  <path
                    d={monthStartPath}
                    fill="none"
                    stroke="var(--fg-2)"
                    strokeWidth={1}
                    strokeOpacity={0.65}
                  />
                )}
                {yearStartPath && (
                  <path
                    d={yearStartPath}
                    fill="none"
                    stroke="var(--fg)"
                    strokeWidth={1.5}
                    strokeOpacity={0.85}
                  />
                )}
                {markerLabels.map((mk) => (
                  <text
                    key={`lbl-${mk.key}`}
                    x={metrics.tickOriginX - 6}
                    y={mk.y + 3.5}
                    textAnchor="end"
                    fill={mk.isYear ? 'var(--fg)' : 'var(--muted)'}
                    fontSize={mk.isYear ? 11.5 : 10}
                    fontWeight={mk.isYear ? 700 : 500}
                    fontFamily="var(--font-mono, ui-monospace, monospace)"
                  >
                    {mk.text}
                  </text>
                ))}
                <g data-wave-pool="1">
                  {WAVE_POOL_INDICES.map((slot) => (
                    <line
                      key={slot}
                      ref={(node) => {
                        waveLineElsRef.current[slot] = node;
                      }}
                      x1={metrics.tickOriginX}
                      y1={0}
                      x2={metrics.tickOriginX}
                      y2={0}
                      visibility="hidden"
                    />
                  ))}
                </g>
                {todayTick && (
                  <g>
                    <line
                      x1={metrics.tickOriginX}
                      y1={todayTick.y}
                      x2={metrics.tickOriginX + todayTick.baseLen}
                      y2={todayTick.y}
                      stroke="var(--accent)"
                      strokeWidth={2}
                      strokeOpacity={1}
                    />
                    <circle
                      cx={metrics.tickOriginX}
                      cy={todayTick.y}
                      r={3.5}
                      fill="var(--accent)"
                      className="today-tick-pulse"
                    />
                  </g>
                )}

                {dayConnectorGroups.map((group) => {
                  const baseLen = dayBaseTickLen(group.date, todayKey);
                  const x2 = metrics.endpointX2;
                  const branchX = metrics.branchX;
                  const x1 = Math.min(x2 - 10, metrics.tickOriginX + baseLen + 6);
                  const hasStem = group.events.length >= 2;
                  return (
                    <g key={`day-${group.date}`} data-connector-group={group.date}>
                      {hasStem && (
                        <path
                          ref={(node) => {
                            if (node) stemElsRef.current.set(group.date, node);
                            else stemElsRef.current.delete(group.date);
                          }}
                          data-connector-stem={group.date}
                          d={`M ${branchX} ${group.tickY} V ${group.lastLabelY - 8}`}
                          fill="none"
                          stroke="var(--line-strong)"
                          strokeWidth={1}
                          strokeOpacity={0.32}
                        />
                      )}
                      {group.events.map((ev, m) => {
                        const prof = connectorStyleProfile(ev);
                        const d =
                          m === 0
                            ? `M ${x1} ${ev.tickY} H ${x2}`
                            : `M ${branchX} ${ev.labelY - 8} Q ${branchX} ${ev.labelY} ${branchX + 8} ${ev.labelY} H ${x2}`;
                        return (
                          <g
                            key={`c-${ev.key}`}
                            ref={(node) => {
                              if (node) connectorElsRef.current.set(ev.key, node);
                              else connectorElsRef.current.delete(ev.key);
                            }}
                            data-connector-key={ev.key}
                            data-rest-op={String(prof.restOp)}
                            data-rest-w={String(prof.restW)}
                            style={{ opacity: prof.restOp }}
                          >
                            <path
                              d={d}
                              fill="none"
                              stroke={prof.stroke}
                              strokeWidth={prof.restW}
                            />
                            <circle cx={x2} cy={ev.labelY} r={prof.dotR} fill={prof.stroke} />
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </svg>

              <div
                ref={cursorElRef}
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 z-10 flex items-center"
                style={{ width: `${metrics.rulerW}px`, willChange: 'transform' }}
              >
                <span
                  ref={cursorBeamElRef}
                  data-cursor-beam="1"
                  className="h-[2px] w-full origin-left rounded-full"
                  style={{
                    marginLeft: `${metrics.cursorBeamMarginLeft}px`,
                    background:
                      'linear-gradient(90deg, var(--accent) 0%, color-mix(in srgb, var(--accent) 45%, transparent) 72%, transparent 100%)',
                    transform: 'translateY(-50%) scaleX(0.720)',
                    opacity: '0.65',
                    willChange: 'transform, opacity',
                  }}
                />
                <span
                  className="absolute top-0 size-[6px] -translate-y-1/2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--surface)]"
                  style={{ left: `${metrics.cursorDotLeft}px` }}
                />
              </div>

              {layout.items.map((ev) => {
                const isToday = ev.deltaDays === 0;
                const isPast = ev.deltaDays < 0;
                const isPersonal = ev.source === 'personal';
                const isSub = ev.source === 'subscription';
                const isTask = ev.source === 'task';
                const deltaText = isPast ? `+${Math.abs(ev.deltaDays)}` : String(ev.deltaDays);
                const dateLabel = formatFullDate(ev.date, locale, intlLocale);

                const ariaLabel =
                  isTask && ev.taskDay?.items.length === 1 && ev.taskDay.items[0]
                    ? t('timeline.openTaskAria', { title: ev.taskDay.items[0].title })
                    : isTask
                      ? t('timeline.openDateAria', { date: ev.date })
                      : isSub || isPersonal
                        ? t('days.timelineEditAria', { title: ev.title })
                        : t('days.timelineAddOnAria', { date: ev.date });

                return (
                  <button
                    key={ev.key}
                    ref={(node) => {
                      if (node) rowElsRef.current.set(ev.key, node);
                      else rowElsRef.current.delete(ev.key);
                    }}
                    type="button"
                    onClick={() => handleRowClick(ev)}
                    aria-label={ariaLabel}
                    style={{
                      top: `${ev.labelY}px`,
                      left: `${metrics.rulerW}px`,
                    }}
                    className="group absolute right-2.5 flex min-h-[44px] origin-left -translate-y-1/2 items-center gap-2 rounded-[9px] px-1.5 py-1 text-left transition-colors hover:bg-[var(--surface-2)]/80 active:bg-[var(--surface-2)] data-[focused=true]:bg-[var(--accent-soft)]/55 sm:right-4 sm:gap-3 sm:px-2.5"
                  >
                    <span className="flex w-10 shrink-0 items-center justify-end sm:w-[52px]">
                      {isToday ? (
                        <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)]">
                          {t('days.timelineToday')}
                        </span>
                      ) : (
                        <span
                          className={cn(
                            'font-mono text-[16px] leading-none tabular-nums sm:text-[18px]',
                            isPast
                              ? isPersonal || (isTask && ev.allDone)
                                ? 'font-semibold text-[var(--success)]/70'
                                : isSub
                                  ? 'font-semibold text-[var(--warning)]/70'
                                  : 'font-medium text-[var(--muted)]'
                              : isPersonal
                                ? 'font-bold text-[var(--success)]'
                                : isSub
                                  ? 'font-bold text-[var(--warning)]'
                                  : isTask
                                    ? 'font-bold text-[var(--accent)]'
                                    : 'font-bold text-[var(--fg)]',
                          )}
                        >
                          {deltaText}
                        </span>
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'truncate text-[13.5px] font-semibold leading-snug sm:text-[14px]',
                            isPersonal
                              ? isPast
                                ? 'text-[var(--success)]/80'
                                : 'text-[var(--success)]'
                              : isSub
                                ? isPast
                                  ? 'text-[var(--warning)]/80'
                                  : 'text-[var(--fg)]'
                                : isTask
                                  ? ev.allDone
                                    ? 'text-[var(--fg-2)]'
                                    : 'text-[var(--fg)]'
                                  : isPast
                                    ? 'text-[var(--fg-2)]'
                                    : 'text-[var(--fg)]',
                          )}
                        >
                          {isSub ? `${ev.title} ${t('subs.renewalSuffix')}` : ev.title}
                        </span>
                        {isSub && ev.priceLabel && (
                          <span className="shrink-0 rounded-[4px] bg-[var(--warning-soft)] px-1.5 py-px font-mono text-[10.5px] font-semibold tabular-nums text-[var(--warning)]">
                            {ev.priceLabel}
                          </span>
                        )}
                        {ev.holidayKind === 'off' && (
                          <span className="shrink-0 rounded-[4px] bg-[var(--success-soft)] px-1 py-px text-[10px] font-semibold text-[var(--success)]">
                            {t('calendar.holidayOff')}
                          </span>
                        )}
                        {ev.holidayKind === 'work' && (
                          <span className="shrink-0 rounded-[4px] bg-[var(--error-soft)] px-1 py-px text-[10px] font-semibold text-[var(--error)]">
                            {t('calendar.holidayWork')}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] tabular-nums text-[var(--muted)]">
                        {dateLabel}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

          <div className="mt-2 flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={isLoadingYear}
              onClick={extendLaterYear}
              className="text-[var(--muted)] hover:text-[var(--fg)]"
            >
              <ArrowDown className="size-3" />
              {t('timeline.loadLater', { year: endYear + 1 })}
            </Button>
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
