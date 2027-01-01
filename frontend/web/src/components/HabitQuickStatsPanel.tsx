import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, ChevronLeft, ChevronRight, Flame } from 'lucide-react';
import { toast } from 'sonner';
import type { Habit, HabitStatsPayload } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { formatIntlDate } from '@/lib/date';
import { getLucideIcon } from '@/lib/icons';
import { keys } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { useI18n, type MessageKey } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const WEEKDAY_KEYS: readonly MessageKey[] = [
  'calendar.weekday.0',
  'calendar.weekday.1',
  'calendar.weekday.2',
  'calendar.weekday.3',
  'calendar.weekday.4',
  'calendar.weekday.5',
  'calendar.weekday.6',
];

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  return { year: y, month: m };
}

function shiftMonth(monthKey: string, dir: -1 | 1): string {
  const { year, month } = parseMonthKey(monthKey);
  const d = new Date(year, month - 1 + dir, 1, 12);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function computeStreaks(checkedDates: Set<string>, todayKey: string): { cur: number; best: number } {
  let cur = 0;
  const start = new Date(`${todayKey}T12:00:00`);
  if (!Number.isNaN(start.getTime())) {
    const cursor = new Date(start);
    if (!checkedDates.has(isoDate(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (checkedDates.has(isoDate(cursor))) {
      cur++;
      cursor.setDate(cursor.getDate() - 1);
    }
  }

  const sorted = [...checkedDates].sort();
  let best = 0;
  let run = 0;
  let prevMs: number | null = null;
  for (const key of sorted) {
    const ms = new Date(`${key}T12:00:00`).getTime();
    if (Number.isNaN(ms)) continue;
    if (prevMs !== null && Math.round((ms - prevMs) / 86_400_000) === 1) {
      run++;
    } else {
      run = 1;
    }
    if (run > best) best = run;
    prevMs = ms;
  }
  return { cur, best };
}

/**
 * Desktop master-detail quick stats & interactive monthly dot calendar for the active habit.
 * Clicking any past/today dot toggles check-in immediately via `POST /api/v2/habits/{id}/toggle-day`.
 */
export function HabitQuickStatsPanel({
  habit,
  todayKey,
  onOpenDetail,
  onCheckin,
}: {
  habit: Habit;
  todayKey: string;
  onOpenDetail: () => void;
  onCheckin: () => void;
}) {
  const queryClient = useQueryClient();
  const [monthKey, setMonthKey] = useState(() => todayKey.slice(0, 7));
  const [pendingDate, setPendingDate] = useState('');

  const { year, month } = parseMonthKey(monthKey);
  const anchor = `${monthKey}-01`;
  const queryKey = keys.habitStats(habit.id, 'month', anchor, year);

  const statsQuery = useQuery({
    queryKey,
    queryFn: () => api.habitStats(habit.id, { range: 'month', anchor, year }),
  });

  const heatmap = statsQuery.data?.heatmap;
  const checkedSet = useMemo(() => {
    const set = new Set<string>();
    if (!heatmap) return set;
    for (const [date, colors] of Object.entries(heatmap)) {
      if (colors && colors.length > 0) set.add(date);
    }
    return set;
  }, [heatmap]);

  const calendarCells = useMemo(() => {
    const first = new Date(year, month - 1, 1, 12);
    const leadingBlanks = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month, 0, 12).getDate();
    const pad = (n: number) => String(n).padStart(2, '0');
    const cells: Array<{ key: string; day: number | null; isFuture: boolean; isToday: boolean }> = [];
    for (let i = 0; i < leadingBlanks; i++) {
      cells.push({ key: `blank-${i}`, day: null, isFuture: false, isToday: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${pad(month)}-${pad(d)}`;
      cells.push({
        key: dateStr,
        day: d,
        isFuture: dateStr > todayKey,
        isToday: dateStr === todayKey,
      });
    }
    return cells;
  }, [year, month, todayKey]);

  const monthPrefix = `${monthKey}-`;
  const monthCheckedCount = useMemo(() => {
    let n = 0;
    for (const d of checkedSet) {
      if (d.startsWith(monthPrefix)) n++;
    }
    return n;
  }, [checkedSet, monthPrefix]);

  const { t, locale, intlLocale } = useI18n();
  const elapsedDaysInMonth = useMemo(() => {
    const daysInMonth = new Date(year, month, 0, 12).getDate();
    if (monthKey < todayKey.slice(0, 7)) return daysInMonth;
    if (monthKey > todayKey.slice(0, 7)) return 0;
    return Number(todayKey.slice(8, 10)) || 1;
  }, [monthKey, todayKey, year, month]);

  const monthRate =
    elapsedDaysInMonth > 0
      ? Math.min(100, Math.round((monthCheckedCount / elapsedDaysInMonth) * 100))
      : 0;
  const streaks = useMemo(() => computeStreaks(checkedSet, todayKey), [checkedSet, todayKey]);

  const handleToggleDay = async (dateStr: string) => {
    if (pendingDate || dateStr > todayKey) return;
    setPendingDate(dateStr);
    const wasChecked = checkedSet.has(dateStr);
    const prevStats = queryClient.getQueryData<HabitStatsPayload>(queryKey);
    const dotColor = habit.color || 'var(--accent)';

    queryClient.setQueryData<HabitStatsPayload>(queryKey, (cur) => {
      if (!cur) return cur;
      const nextMap = { ...cur.heatmap };
      if (wasChecked) delete nextMap[dateStr];
      else nextMap[dateStr] = [dotColor];
      return { ...cur, heatmap: nextMap };
    });

    try {
      const res = await api.toggleHabitDay(habit.id, dateStr);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.habits }),
        queryClient.invalidateQueries({ queryKey: ['habit-stats'] }),
        queryClient.invalidateQueries({ queryKey: ['habit-timeline'] }),
        queryClient.invalidateQueries({ queryKey: ['stats'] }),
      ]);
      toast.success(
        res.checked
          ? t('habits.backfillChecked', { date: dateStr })
          : t('habits.backfillUnchecked', { date: dateStr }),
      );
    } catch (err) {
      if (prevStats) queryClient.setQueryData(queryKey, prevStats);
      toast.error(formatUserError(err));
    } finally {
      setPendingDate('');
    }
  };

  const Icon = getLucideIcon(habit.icon);
  const canGoNext = monthKey < todayKey.slice(0, 7);

  return (
    <Panel className="sticky top-[calc(24px+env(safe-area-inset-top))] space-y-4 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="grid size-10 shrink-0 place-items-center rounded-[11px]"
            style={{
              backgroundColor: `${habit.color || '#3250d2'}1a`,
              color: habit.color || 'var(--accent)',
            }}
          >
            <Icon className="size-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-[var(--fg)]">{habit.name}</h2>
            {habit.description && (
              <p className="truncate text-[11.5px] text-[var(--muted)]">{habit.description}</p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" onClick={onOpenDetail}>
            <BarChart3 className="size-3.5" />
            {t('habits.detailStats')}
          </Button>
        </div>
      </div>

      {/* 4 compact KPIs */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[var(--muted)]">{t('habits.monthDays')}</div>
          <div className="mt-0.5 font-mono text-[20px] leading-tight font-bold text-[var(--fg)] tabular-nums">
            {monthCheckedCount}
            <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">
              {t('common.dayUnit')}
            </span>
          </div>
        </div>
        <div className="rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[var(--muted)]">{t('habits.totalDays')}</div>
          <div className="mt-0.5 font-mono text-[20px] leading-tight font-bold text-[var(--fg)] tabular-nums">
            {habit.total_days}
            <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">
              {t('common.dayUnit')}
            </span>
          </div>
        </div>
        <div className="rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[var(--muted)]">{t('habits.monthRate')}</div>
          <div className="mt-0.5 font-mono text-[20px] leading-tight font-bold text-[var(--accent)] tabular-nums">
            {monthRate}%
          </div>
        </div>
        <div className="rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[var(--muted)]">{t('habits.streakBest')}</div>
          <div className="mt-0.5 flex items-baseline gap-1 font-mono text-[18px] leading-tight font-bold text-[var(--fg)] tabular-nums">
            <Flame className="size-3.5 shrink-0 self-center text-[var(--q1)]" />
            <span>{streaks.cur}</span>
            <span className="text-[12px] font-normal text-[var(--muted)]">/ {streaks.best}</span>
          </div>
        </div>
      </div>

      {/* Interactive monthly dot calendar */}
      <div className="space-y-2 border-t border-[var(--line-2)] pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-[var(--fg)]">
            {locale === 'en'
              ? formatIntlDate(
                  intlLocale,
                  { year: 'numeric', month: 'long' },
                  new Date(year, month - 1, 1),
                )
              : t('datePicker.yearMonth', { year, month })}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('datePicker.prevMonth')}
              onClick={() => setMonthKey((m) => shiftMonth(m, -1))}
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('datePicker.nextMonth')}
              disabled={!canGoNext}
              onClick={() => setMonthKey((m) => shiftMonth(m, 1))}
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[10.5px] font-medium text-[var(--muted)]">
          {WEEKDAY_KEYS.map((key) => (
            <span key={key}>{t(key)}</span>
          ))}
        </div>

        {statsQuery.isPending && !statsQuery.data ? (
          <Skeleton className="h-[188px] w-full rounded-[10px]" />
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell) => {
              if (cell.day === null) return <span key={cell.key} className="size-8" aria-hidden />;
              const checked = checkedSet.has(cell.key);
              const accentColor = habit.color || 'var(--accent)';
              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={cell.isFuture || pendingDate === cell.key}
                  aria-label={t(checked ? 'habits.dayCheckedAria' : 'habits.dayUncheckedAria', {
                    date: cell.key,
                  })}
                  aria-pressed={checked}
                  onClick={() => void handleToggleDay(cell.key)}
                  className={cn(
                    'relative mx-auto flex size-8 items-center justify-center rounded-full font-mono text-[11.5px] font-semibold transition-[transform,background-color,color,opacity] tabular-nums active:scale-92',
                    cell.isFuture && 'cursor-not-allowed text-[var(--faint)] opacity-45',
                    !cell.isFuture && !checked && 'bg-[var(--surface-2)] text-[var(--fg-2)] hover:bg-[var(--pill)]',
                    checked && 'text-white shadow-[0_1px_2px_rgba(0,0,0,0.16)]',
                    cell.isToday && !checked && 'ring-1.5 ring-[var(--accent)]',
                  )}
                  style={checked ? { backgroundColor: accentColor } : undefined}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <Button type="button" size="sm" className="w-full" onClick={onCheckin}>
        {t('habits.recordToday')}
      </Button>
    </Panel>
  );
}
