import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Crosshair } from 'lucide-react';
import type { AlmanacEvent, DayEvent } from '@today/shared';
import { useAlmanac } from '@/lib/queries';
import { formatIntlDate } from '@/lib/date';
import { haptic } from '@/lib/haptics';
import { useI18n } from '@/lib/i18n';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Panel } from '@/components/ui/panel';
import { TaskListSkeleton } from '@/components/ui/skeleton';
import { InlineAlert } from '@/components/ui/inline-alert';
import { EmptyState } from '@/components/ui/empty-state';
import { NextHolidayStrip } from '@/components/NextHolidayStrip';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { formatUserError } from '@/lib/api';
import { cn } from '@/lib/utils';

export const DAY_PX = 10;
export const MIN_EVENT_GAP = 56;
const TOP_PAD = 24;
const BOTTOM_PAD = 32;
const RULER_SVG_W = 108;
const TICK_ORIGIN_X = 38;

export interface TimelineEventItem {
  key: string;
  date: string;
  title: string;
  source: 'almanac' | 'personal';
  kind: 'solar_term' | 'festival' | 'countdown' | 'countup';
  holidayKind?: 'off' | 'work' | '';
  deltaDays: number;
  personalEvent?: DayEvent;
}

export interface PositionedTimelineEvent extends TimelineEventItem {
  tickY: number;
  labelY: number;
}

function parseIsoDayIndex(dateStr: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return Number.NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return Math.floor(Date.UTC(y, mo - 1, d) / 86_400_000);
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

export function buildTimelineEvents(opts: {
  year: number;
  from: string;
  to: string;
  todayKey: string;
  almanacEvents: AlmanacEvent[];
  personalEvents: DayEvent[];
  filter: 'all' | 'mine';
}): TimelineEventItem[] {
  const { year, from, to, todayKey, almanacEvents, personalEvents, filter } = opts;
  const todayIdx = parseIsoDayIndex(todayKey);
  const items: TimelineEventItem[] = [];

  if (filter === 'all') {
    for (let i = 0; i < almanacEvents.length; i++) {
      const ev = almanacEvents[i]!;
      if (ev.date < from || ev.date > to) continue;
      const idx = parseIsoDayIndex(ev.date);
      if (!Number.isFinite(idx)) continue;
      items.push({
        key: `alm-${ev.kind}-${ev.date}-${ev.title}-${i}`,
        date: ev.date,
        title: ev.title,
        source: 'almanac',
        kind: ev.kind,
        holidayKind: ev.holiday_kind ?? '',
        deltaDays: Number.isFinite(todayIdx) ? idx - todayIdx : 0,
      });
    }
  }

  const fromYear = Number(from.slice(0, 4));
  const toYear = Number(to.slice(0, 4));
  const candidateYears: number[] = [];
  if (Number.isFinite(fromYear) && Number.isFinite(toYear) && toYear >= fromYear) {
    for (let y = fromYear; y <= toYear; y++) candidateYears.push(y);
  } else {
    candidateYears.push(year);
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

  const kindRank = (it: TimelineEventItem) => {
    if (it.source === 'personal') return 0;
    if (it.kind === 'festival') return 1;
    return 2;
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

export function layoutTimelineEvents(
  events: TimelineEventItem[],
  fromDate: string,
  toDate: string,
  todayKey: string,
  dayPx = DAY_PX,
  minGap = MIN_EVENT_GAP,
): {
  items: PositionedTimelineEvent[];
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
  const rulerHeight = TOP_PAD + Math.max(0, totalDays - 1) * dayPx + BOTTOM_PAD;

  const todayIdx = parseIsoDayIndex(todayKey);
  const todayY =
    Number.isFinite(todayIdx) && todayIdx >= fromDayIndex && todayIdx <= toDayIndex
      ? TOP_PAD + (todayIdx - fromDayIndex) * dayPx
      : null;

  const items: PositionedTimelineEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    const idx = parseIsoDayIndex(ev.date);
    const tickY = Number.isFinite(idx) ? TOP_PAD + (idx - fromDayIndex) * dayPx : TOP_PAD;
    const prev = items[i - 1];
    const labelY = prev ? Math.max(tickY, prev.labelY + minGap) : Math.max(tickY, TOP_PAD);
    items.push({ ...ev, tickY, labelY });
  }

  const lastLabelY = items.length > 0 ? items[items.length - 1]!.labelY : 0;
  const totalHeight = Math.max(rulerHeight, lastLabelY + minGap * 0.5 + BOTTOM_PAD);

  return { items, totalHeight, totalDays, todayY, fromDayIndex };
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

export function DaysTimeline({
  todayKey,
  personalEvents,
  onEditEvent,
  onCreateOnDate,
}: {
  todayKey: string;
  personalEvents: DayEvent[];
  onEditEvent: (ev: DayEvent) => void;
  onCreateOnDate: (date: string) => void;
}) {
  const { t, locale, intlLocale } = useI18n();
  const currentYear = Number(todayKey.slice(0, 4)) || new Date().getFullYear();
  const [activeYear, setActiveYear] = useState<number>(currentYear);
  const [filter, setFilter] = useState<'all' | 'mine'>('all');
  const [pendingScrollToday, setPendingScrollToday] = useState<boolean>(true);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cursorElRef = useRef<HTMLDivElement | null>(null);
  const rowElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const programmaticScrollUntilRef = useRef<number>(0);
  const lastDetentKeyRef = useRef<string | null>(null);
  const lastDetentYearRef = useRef<number | null>(null);
  const lastDetentMonthRef = useRef<string | null>(null);
  const lastDetentTodayRef = useRef<boolean>(false);
  const lastHapticAtRef = useRef<number>(0);

  const yearOptions = useMemo(
    () => [currentYear - 1, currentYear, currentYear + 1],
    [currentYear],
  );

  // Single 3-year fetch enables seamless scrolling across last / current / next year with zero reload.
  const almanacQuery = useAlmanac(currentYear, '3y');
  const fromDate = almanacQuery.data?.from || `${currentYear - 1}-01-01`;
  const toDate = almanacQuery.data?.to || `${currentYear + 1}-12-31`;

  const mergedEvents = useMemo(
    () =>
      buildTimelineEvents({
        year: currentYear,
        from: fromDate,
        to: toDate,
        todayKey,
        almanacEvents: almanacQuery.data?.events ?? [],
        personalEvents,
        filter,
      }),
    [currentYear, fromDate, toDate, todayKey, almanacQuery.data?.events, personalEvents, filter],
  );

  const layout = useMemo(
    () => layoutTimelineEvents(mergedEvents, fromDate, toDate, todayKey),
    [mergedEvents, fromDate, toDate, todayKey],
  );

  const { ticks, yearBoundaryY, monthMarkers } = useMemo(() => {
    const list: Array<{
      y: number;
      date: string;
      isToday: boolean;
      isPast: boolean;
      isMonthStart: boolean;
      isYearStart: boolean;
      markerLabel: string;
    }> = [];
    const boundaries = new Map<number, number>();
    const months: Array<{ key: string; y: number }> = [];
    for (let i = 0; i < layout.totalDays; i++) {
      const date = formatDayFromIndex(layout.fromDayIndex + i);
      const yPos = TOP_PAD + i * DAY_PX;
      const isYearStart = date.endsWith('-01-01');
      const isMonthStart = date.endsWith('-01');
      const yNum = Number(date.slice(0, 4));
      if (isYearStart) {
        boundaries.set(yNum, yPos);
      } else if (isMonthStart) {
        months.push({ key: date.slice(0, 7), y: yPos });
      }
      let markerLabel = '';
      if (isYearStart) {
        markerLabel = String(yNum);
      } else if (isMonthStart) {
        const mo = Number(date.slice(5, 7));
        markerLabel =
          locale === 'en'
            ? formatIntlDate(intlLocale, { month: 'short' }, new Date(yNum, mo - 1, 1, 12))
            : t('days.timelineMonth', { month: mo });
      }
      list.push({
        y: yPos,
        date,
        isToday: date === todayKey,
        isPast: date < todayKey,
        isMonthStart,
        isYearStart,
        markerLabel,
      });
    }
    return { ticks: list, yearBoundaryY: boundaries, monthMarkers: months };
  }, [layout.fromDayIndex, layout.totalDays, todayKey, locale, intlLocale, t]);

  const scrollToToday = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (layout.todayY === null || !containerRef.current) return;
      programmaticScrollUntilRef.current = Date.now() + (behavior === 'smooth' ? 900 : 120);
      const rect = containerRef.current.getBoundingClientRect();
      const targetTop = window.scrollY + rect.top + layout.todayY - window.innerHeight * 0.36;
      window.scrollTo({ top: Math.max(0, targetTop), behavior });
    },
    [layout.todayY],
  );

  const handleSelectYear = useCallback(
    (nextYear: number) => {
      haptic('light');
      setActiveYear(nextYear);
      if (nextYear === currentYear && layout.todayY !== null) {
        scrollToToday('smooth');
        return;
      }
      const boundaryY = yearBoundaryY.get(nextYear);
      if (boundaryY !== undefined && containerRef.current) {
        programmaticScrollUntilRef.current = Date.now() + 900;
        const rect = containerRef.current.getBoundingClientRect();
        const targetTop = window.scrollY + rect.top + boundaryY - window.innerHeight * 0.24;
        window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      }
    },
    [currentYear, layout.todayY, scrollToToday, yearBoundaryY],
  );

  useLayoutEffect(() => {
    if (!pendingScrollToday || !almanacQuery.data || layout.todayY === null) return;
    setActiveYear(currentYear);
    document.documentElement.dataset['routeScrollManaged'] = '/days';
    scrollToToday('auto');
    setPendingScrollToday(false);
  }, [pendingScrollToday, almanacQuery.data, layout.todayY, scrollToToday, currentYear]);

  const checkHapticDetent = useCallback(
    (focusY: number) => {
      const now = Date.now();
      if (now < programmaticScrollUntilRef.current || prefersReducedMotion()) return;

      const probeY = focusY + 24;
      let resolvedYear = yearOptions[0] ?? currentYear;
      for (const y of yearOptions) {
        const yPos = yearBoundaryY.get(y);
        if (yPos !== undefined && yPos <= probeY) resolvedYear = y;
      }

      const nearToday = layout.todayY !== null && Math.abs(focusY - layout.todayY) <= 14;
      let bestKey: string | null = null;
      let bestDist = Infinity;
      for (const ev of layout.items) {
        const dist = Math.abs(ev.labelY - focusY);
        if (dist <= 40 && dist < bestDist) {
          bestDist = dist;
          bestKey = ev.key;
        }
      }
      let nearMonthKey: string | null = null;
      for (const mk of monthMarkers) {
        if (Math.abs(mk.y - focusY) <= 10) {
          nearMonthKey = mk.key;
          break;
        }
      }

      // Seed baseline silently on first measurement so initial render never buzzes.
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
    [yearOptions, currentYear, yearBoundaryY, layout.todayY, layout.items, monthMarkers],
  );

  // Direct DOM scroll choreography (zero React re-renders per frame) + synchronous touchmove detents.
  useEffect(() => {
    if (layout.items.length === 0 && yearBoundaryY.size === 0) return;
    let rafId = 0;

    const updateScrollMotion = () => {
      rafId = 0;
      const el = containerRef.current;
      if (!el) return;
      const focusY = window.innerHeight * 0.36 - el.getBoundingClientRect().top;

      if (cursorElRef.current) {
        const clamped = Math.max(TOP_PAD, Math.min(layout.totalHeight - BOTTOM_PAD, focusY));
        cursorElRef.current.style.transform = `translate3d(0, ${clamped.toFixed(1)}px, 0)`;
      }

      const reduced = prefersReducedMotion();
      let bestKey: string | null = null;
      let bestDist = Infinity;
      if (!reduced) {
        for (const ev of layout.items) {
          const dist = Math.abs(ev.labelY - focusY);
          if (dist <= 40 && dist < bestDist) {
            bestDist = dist;
            bestKey = ev.key;
          }
        }
      }

      for (const ev of layout.items) {
        const rowEl = rowElsRef.current.get(ev.key);
        if (!rowEl) continue;
        if (reduced) {
          rowEl.style.transform = '';
          rowEl.style.opacity = '';
          delete rowEl.dataset['focused'];
          delete rowEl.dataset['far'];
          continue;
        }
        const dist = Math.abs(ev.labelY - focusY);
        if (dist <= 600) {
          const tVal = Math.max(0, 1 - dist / 240);
          const eased = tVal * tVal * (3 - 2 * tVal);
          const scale = 0.97 + 0.045 * eased;
          const shiftX = 5 * eased;
          const opacity = 0.62 + 0.38 * eased;
          rowEl.style.transform = `translate3d(${shiftX.toFixed(1)}px, 0, 0) scale3d(${scale.toFixed(4)}, ${scale.toFixed(4)}, 1)`;
          rowEl.style.opacity = opacity.toFixed(3);
          delete rowEl.dataset['far'];
        } else if (rowEl.dataset['far'] !== '1') {
          rowEl.style.transform = 'translate3d(0, 0, 0) scale3d(0.97, 0.97, 1)';
          rowEl.style.opacity = '0.62';
          rowEl.dataset['far'] = '1';
        }
        if (ev.key === bestKey) {
          rowEl.dataset['focused'] = 'true';
        } else {
          delete rowEl.dataset['focused'];
        }
      }

      if (Date.now() >= programmaticScrollUntilRef.current) {
        const probeY = focusY + 24;
        let resolved = yearOptions[0] ?? currentYear;
        for (const y of yearOptions) {
          const yPos = yearBoundaryY.get(y);
          if (yPos !== undefined && yPos <= probeY) resolved = y;
        }
        setActiveYear((prev) => (prev === resolved ? prev : resolved));
        checkHapticDetent(focusY);
      }
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateScrollMotion);
    };

    // iOS 17.4+ switch Taptic Engine requires a synchronous call inside the touch gesture stack.
    const onTouchMove = () => {
      if (Date.now() < programmaticScrollUntilRef.current || prefersReducedMotion()) return;
      const el = containerRef.current;
      if (!el) return;
      const focusY = window.innerHeight * 0.36 - el.getBoundingClientRect().top;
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
  }, [layout.items, layout.totalHeight, yearBoundaryY, yearOptions, currentYear, checkHapticDetent]);

  const handleJumpToday = () => {
    handleSelectYear(currentYear);
  };

  return (
    <div className="space-y-3">
      <div className="sticky top-[var(--mobile-top-offset)] z-20 -mx-1 flex flex-wrap items-center justify-between gap-2 bg-[color-mix(in_srgb,var(--bg)_90%,transparent)] px-1 py-1.5 backdrop-blur-[10px] md:top-[var(--mygo-titlebar-height,0px)]">
        <div className="flex items-center gap-2">
          <Select value={String(activeYear)} onValueChange={(v) => handleSelectYear(Number(v))}>
            <SelectTrigger
              aria-label={t('days.timelineYearAria')}
              className="h-8 min-w-[96px] text-[12.5px]"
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

          <SegmentedTabs<'all' | 'mine'>
            ariaLabel={t('days.timelineFilterAria')}
            value={filter}
            onChange={setFilter}
            className="min-h-8 md:min-h-8"
            options={[
              { value: 'all', label: t('days.timelineFilterAll') },
              { value: 'mine', label: t('days.timelineFilterMine') },
            ]}
          />
        </div>

        <button
          type="button"
          onClick={handleJumpToday}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-[12px] font-medium text-[var(--fg)] shadow-(--shadow-button) transition-[border-color,background-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[var(--line-strong)] hover:bg-[var(--surface-2)] active:scale-[0.97]"
        >
          <Crosshair className="size-3.5 text-[var(--accent)]" />
          <span>{t('days.timelineToday')}</span>
        </button>
      </div>

      <NextHolidayStrip holiday={almanacQuery.data?.next_holiday} />

      {almanacQuery.isPending && !almanacQuery.data ? (
        <TaskListSkeleton rows={6} />
      ) : almanacQuery.error && !almanacQuery.data ? (
        <InlineAlert>{formatUserError(almanacQuery.error)}</InlineAlert>
      ) : layout.items.length === 0 ? (
        <EmptyState tone="accent" title={t('days.timelineEmpty')} description="" />
      ) : (
        <Panel className="overflow-hidden px-2.5 py-2 sm:px-4">
          <div
            ref={containerRef}
            className="relative w-full"
            style={{ height: `${layout.totalHeight}px` }}
          >
            {/* Single lightweight SVG: daily horizontal ruler + smooth S-curve connectors */}
            <svg
              width={RULER_SVG_W}
              height={layout.totalHeight}
              viewBox={`0 0 ${RULER_SVG_W} ${layout.totalHeight}`}
              className="pointer-events-none absolute top-0 left-0 select-none"
              aria-hidden="true"
            >
              {ticks.map((tk) => {
                const tickLen = tk.isToday ? 28 : tk.isYearStart ? 24 : tk.isMonthStart ? 18 : 11;
                const isCurrentYearStart = tk.isYearStart && tk.date.startsWith(`${currentYear}-`);
                const stroke = tk.isToday
                  ? 'var(--accent)'
                  : tk.isYearStart
                    ? 'var(--fg)'
                    : tk.isPast
                      ? 'var(--line-strong)'
                      : 'var(--fg)';
                return (
                  <g key={tk.date}>
                    {tk.markerLabel && (
                      <text
                        x={TICK_ORIGIN_X - 6}
                        y={tk.y + 3.5}
                        textAnchor="end"
                        fontSize={tk.isYearStart ? 10.5 : 10}
                        fontWeight={tk.isYearStart ? 700 : 600}
                        fill={
                          isCurrentYearStart
                            ? 'var(--accent)'
                            : tk.isYearStart
                              ? 'var(--fg)'
                              : tk.isPast
                                ? 'var(--faint)'
                                : 'var(--muted)'
                        }
                      >
                        {tk.markerLabel}
                      </text>
                    )}
                    <line
                      x1={TICK_ORIGIN_X}
                      x2={TICK_ORIGIN_X + tickLen}
                      y1={tk.y}
                      y2={tk.y}
                      stroke={stroke}
                      strokeWidth={tk.isToday ? 2.4 : tk.isYearStart ? 1.8 : tk.isMonthStart ? 1.4 : 1}
                      strokeOpacity={
                        tk.isToday
                          ? 1
                          : tk.isYearStart
                            ? 0.9
                            : tk.isPast
                              ? 0.55
                              : tk.isMonthStart
                                ? 0.72
                                : 0.34
                      }
                      strokeLinecap="round"
                    />
                    {tk.isToday && (
                      <>
                        <circle
                          cx={TICK_ORIGIN_X + tickLen}
                          cy={tk.y}
                          r={4.2}
                          fill="var(--accent)"
                          fillOpacity={0.32}
                          className="today-tick-pulse"
                        />
                        <circle
                          cx={TICK_ORIGIN_X + tickLen}
                          cy={tk.y}
                          r={2.3}
                          fill="var(--accent)"
                        />
                      </>
                    )}
                  </g>
                );
              })}

              {layout.items.map((ev) => {
                const isToday = ev.deltaDays === 0;
                const isPast = ev.deltaDays < 0;
                const x1 = isToday ? TICK_ORIGIN_X + 28 : TICK_ORIGIN_X + 14;
                const x2 = RULER_SVG_W - 2;
                const midX = x1 + (x2 - x1) * 0.52;
                const d = `M ${x1} ${ev.tickY} C ${midX} ${ev.tickY}, ${midX} ${ev.labelY}, ${x2} ${ev.labelY}`;
                const stroke = isToday
                  ? 'var(--accent)'
                  : ev.source === 'personal'
                    ? 'var(--success)'
                    : isPast
                      ? 'var(--line-strong)'
                      : 'var(--fg)';
                const strokeOpacity = isToday
                  ? 0.9
                  : ev.source === 'personal'
                    ? isPast
                      ? 0.45
                      : 0.78
                    : isPast
                      ? 0.55
                      : 0.42;
                return (
                  <g key={`c-${ev.key}`}>
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isToday || ev.source === 'personal' ? 1.5 : 1.15}
                      strokeOpacity={strokeOpacity}
                    />
                    <circle
                      cx={x2}
                      cy={ev.labelY}
                      r={isToday ? 2.8 : 2}
                      fill={stroke}
                      fillOpacity={strokeOpacity}
                    />
                  </g>
                );
              })}
            </svg>

            {/* Subtle crown focus cursor riding the left tick ruler */}
            <div
              ref={cursorElRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 z-10 flex items-center"
              style={{ width: `${RULER_SVG_W}px`, willChange: 'transform' }}
            >
              <span
                className="h-[2px] w-full -translate-y-1/2 rounded-full"
                style={{
                  marginLeft: `${TICK_ORIGIN_X - 4}px`,
                  background:
                    'linear-gradient(90deg, var(--accent) 0%, color-mix(in srgb, var(--accent) 45%, transparent) 72%, transparent 100%)',
                }}
              />
              <span className="absolute left-[35px] size-[6px] -translate-y-1/2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--surface)]" />
            </div>

            {/* Right-aligned event rows with exact delta column & relaxed vertical centers */}
            {layout.items.map((ev) => {
              const isToday = ev.deltaDays === 0;
              const isPast = ev.deltaDays < 0;
              const isPersonal = ev.source === 'personal';
              const deltaText = isPast ? `+${Math.abs(ev.deltaDays)}` : String(ev.deltaDays);
              const dateLabel = formatFullDate(ev.date, locale, intlLocale);

              return (
                <button
                  key={ev.key}
                  ref={(node) => {
                    if (node) {
                      rowElsRef.current.set(ev.key, node);
                    } else {
                      rowElsRef.current.delete(ev.key);
                    }
                  }}
                  type="button"
                  onClick={() => {
                    if (ev.personalEvent) {
                      onEditEvent(ev.personalEvent);
                    } else {
                      onCreateOnDate(ev.date);
                    }
                  }}
                  aria-label={
                    isPersonal
                      ? t('days.timelineEditAria', { title: ev.title })
                      : t('days.timelineAddOnAria', { date: ev.date })
                  }
                  style={{
                    top: `${ev.labelY}px`,
                    left: `${RULER_SVG_W}px`,
                  }}
                  className="group absolute right-0 flex min-h-[44px] origin-left -translate-y-1/2 items-center gap-2 rounded-[9px] px-1.5 py-1 text-left transition-colors hover:bg-[var(--surface-2)]/80 active:bg-[var(--surface-2)] data-[focused=true]:bg-[var(--accent-soft)]/55 sm:gap-3 sm:px-2.5"
                >
                  <span className="flex w-[44px] shrink-0 items-center justify-end sm:w-[54px]">
                    {isToday ? (
                      <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)]">
                        {t('days.timelineToday')}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          'font-mono text-[16px] leading-none tabular-nums sm:text-[18px]',
                          isPast
                            ? isPersonal
                              ? 'font-semibold text-[var(--success)]/70'
                              : 'font-medium text-[var(--muted)]'
                            : isPersonal
                              ? 'font-bold text-[var(--success)]'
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
                            : isPast
                              ? 'text-[var(--fg-2)]'
                              : 'text-[var(--fg)]',
                        )}
                      >
                        {ev.title}
                      </span>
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
        </Panel>
      )}
    </div>
  );
}
