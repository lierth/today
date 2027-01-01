import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import type { Habit, HabitSubprojectStat } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { formatMetric, getLucideIcon } from '@/lib/icons';
import { translate, useI18n } from '@/lib/i18n';
import { Panel } from './ui/panel';
import { SegmentedTabs } from './SegmentedTabs';
import { Button } from './ui/button';
import { TaskListSkeleton } from './ui/skeleton';
import { cn } from '@/lib/utils';

type StatsRange = 'day' | 'week' | 'month' | 'year' | 'all';

function parseIso(raw: string): Date {
  const [y, m, d] = raw.split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1, 12);
}

function addDays(base: Date, delta: number): Date {
  const next = new Date(base);
  next.setDate(next.getDate() + delta);
  return next;
}

function shiftAnchor(anchor: string, range: StatsRange, dir: -1 | 1): string {
  const d = parseIso(anchor);
  if (range === 'day') return isoDate(addDays(d, dir));
  if (range === 'week') return isoDate(addDays(d, dir * 7));
  if (range === 'year') {
    const next = new Date(d.getFullYear() + dir, d.getMonth(), 1);
    return isoDate(next);
  }
  const next = new Date(d.getFullYear(), d.getMonth() + dir, 1);
  return isoDate(next);
}

function rangeTitle(range: StatsRange, anchor: string, start: string, end: string): string {
  if (range === 'all') return translate('habits.allTime');
  if (range === 'year') return translate('common.yearSuffix', { year: anchor.slice(0, 4) });
  if (range === 'month') {
    return translate('common.yearMonthLabel', {
      year: anchor.slice(0, 4),
      month: Number(anchor.slice(5, 7)),
    });
  }
  if (range === 'day') return anchor;
  return `${start.slice(5)} ~ ${end.slice(5)}`;
}

function DonutChart({
  subprojects,
  mode,
}: {
  subprojects: HabitSubprojectStat[];
  mode: 'count' | 'value';
}) {
  const items = subprojects.filter((sp) => (mode === 'count' ? sp.count > 0 : sp.total > 0));
  const total = items.reduce((acc, sp) => acc + (mode === 'count' ? sp.count : sp.total), 0);
  if (total <= 0) {
    return (
      <div className="py-6 text-center text-[12.5px] text-[var(--muted)]">
        {translate('habits.emptyStats')}
      </div>
    );
  }
  const r = 46;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-around">
      <svg
        viewBox="0 0 120 120"
        className="size-[132px] shrink-0"
        role="img"
        aria-label={translate('habits.subprojectShare')}
      >
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="var(--line-2)"
          strokeWidth="16"
        />
        {items.map((sp) => {
          const val = mode === 'count' ? sp.count : sp.total;
          const frac = val / total;
          const len = frac * c;
          const dashOffset = -offset;
          offset += len;
          return (
            <circle
              key={sp.id}
              cx="60"
              cy="60"
              r={r}
              fill="none"
              stroke={sp.color || 'var(--accent)'}
              strokeWidth="16"
              strokeDasharray={`${len} ${c - len}`}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 60 60)"
            />
          );
        })}
        <text
          x="60"
          y="58"
          textAnchor="middle"
          className="fill-[var(--fg)] font-mono text-[14px] font-bold"
        >
          {formatMetric(total)}
        </text>
        <text
          x="60"
          y="72"
          textAnchor="middle"
          className="fill-[var(--muted)] text-[9.5px]"
        >
          {mode === 'count'
            ? translate('habits.totalLogsLabel')
            : translate('habits.totalValueLabel')}
        </text>
      </svg>

      <div className="grid w-full grid-cols-2 gap-x-4 gap-y-2 sm:w-auto sm:min-w-[180px]">
        {items.map((sp) => {
          const pct = mode === 'count' ? sp.share_count : sp.share_value;
          return (
            <div key={sp.id} className="flex items-center justify-between gap-2 text-[12px]">
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="size-2.5 shrink-0 rounded-[3px]"
                  style={{ backgroundColor: sp.color || 'var(--accent)' }}
                />
                <span className="truncate text-[var(--fg-2)]">{sp.name}</span>
              </span>
              <span className="shrink-0 font-mono text-[11.5px] font-semibold tabular-nums text-[var(--fg)]">
                {pct.toFixed(1)}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SubprojectBarChart({ sp }: { sp: HabitSubprojectStat }) {
  if (sp.series.length === 0) return null;
  const maxVal = Math.max(...sp.series.map((p) => p.value), 1);
  const pts = sp.series.slice(-24);
  return (
    <div className="space-y-2 rounded-[11px] border border-[var(--line)] bg-[var(--card-2)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="size-2.5 shrink-0 rounded-[3px]"
            style={{ backgroundColor: sp.color || 'var(--accent)' }}
          />
          <span className="truncate text-[13px] font-semibold text-[var(--fg)]">{sp.name}</span>
        </div>
        <div className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--muted)]">
          {translate('habits.subprojectMeta', {
            total: formatMetric(sp.total),
            unit: sp.unit,
            count: sp.count,
            avg: formatMetric(sp.avg_per_log),
          })}
        </div>
      </div>

      <div className="flex h-[72px] items-end gap-1 pt-2">
        {pts.map((pt) => {
          const pct = Math.max(8, Math.round((pt.value / maxVal) * 100));
          return (
            <div key={pt.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <div
                className="w-full max-w-[14px] rounded-t-[3px] transition-all"
                style={{
                  height: `${pct}%`,
                  backgroundColor: sp.color || 'var(--accent)',
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between font-mono text-[10px] tabular-nums text-[var(--muted)]">
        <span>{pts[0]?.date.slice(5)}</span>
        <span>
          {translate('habits.subprojectRange', {
            max: formatMetric(sp.max_value),
            min: formatMetric(sp.min_value),
            unit: sp.unit,
          })}
        </span>
        <span>{pts[pts.length - 1]?.date.slice(5)}</span>
      </div>
    </div>
  );
}

function AnnualHeatmap({
  year,
  heatmap,
  subprojects,
  onYearChange,
}: {
  year: number;
  heatmap: Record<string, string[]>;
  subprojects: HabitSubprojectStat[];
  onYearChange: (y: number) => void;
}) {
  const months = useMemo(() => {
    return Array.from({ length: 12 }, (_, mIdx) => {
      const m = mIdx + 1;
      const daysInMonth = new Date(year, m, 0).getDate();
      const pad = (n: number) => String(n).padStart(2, '0');
      return {
        month: m,
        days: Array.from({ length: daysInMonth }, (_, dIdx) => {
          const key = `${year}-${pad(m)}-${pad(dIdx + 1)}`;
          return { key, colors: heatmap[key] ?? [] };
        }),
      };
    });
  }, [year, heatmap]);

  return (
    <Panel className="space-y-3 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-semibold text-[var(--fg)]">
          {translate('habits.heatmapTitle', { year })}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label={translate('common.prevYear')}
            onClick={() => onYearChange(year - 1)}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label={translate('common.nextYear')}
            onClick={() => onYearChange(year + 1)}
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="space-y-[3px] overflow-x-auto pb-1">
        {months.map(({ month, days }) => (
          <div key={month} className="flex items-center gap-1.5">
            <span className="w-4 shrink-0 text-right font-mono text-[10px] tabular-nums text-[var(--muted)]">
              {month}
            </span>
            <div className="grid flex-1 grid-cols-[repeat(31,minmax(6px,1fr))] gap-[2px]">
              {days.map(({ key, colors }) => {
                const count = colors.length;
                return (
                  <div
                    key={key}
                    aria-label={
                      count > 0 ? translate('habits.dayCheckedAria', { date: key }) : key
                    }
                    className="aspect-square min-h-[7px] overflow-hidden rounded-[2px] bg-[var(--pill)]"
                  >
                    {count === 1 ? (
                      <div className="h-full w-full" style={{ backgroundColor: colors[0] }} />
                    ) : count > 1 ? (
                      <div className="grid h-full w-full grid-cols-2">
                        {colors.slice(0, 4).map((c, idx) => (
                          <div key={idx} style={{ backgroundColor: c }} />
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {subprojects.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-[var(--muted)]">
          {subprojects.map((sp) => (
            <span key={sp.id} className="inline-flex items-center gap-1">
              <span
                className="size-2 rounded-[2px]"
                style={{ backgroundColor: sp.color || 'var(--accent)' }}
              />
              {sp.name}
            </span>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function HabitStatsView({
  habit,
  todayKey,
  onBack,
  onCheckin,
  onEdit,
}: {
  habit: Habit;
  todayKey: string;
  onBack: () => void;
  onCheckin: () => void;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const [range, setRange] = useState<StatsRange>('month');
  const [anchor, setAnchor] = useState(todayKey);
  const [year, setYear] = useState(() => Number(todayKey.slice(0, 4)) || new Date().getFullYear());
  const [shareMode, setShareMode] = useState<'count' | 'value'>('count');

  const statsQuery = useQuery({
    queryKey: keys.habitStats(habit.id, range, anchor, year),
    queryFn: () => api.habitStats(habit.id, { range, anchor, year }),
  });

  const Icon = getLucideIcon(habit.icon);
  const stats = statsQuery.data;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 text-[13px] font-medium text-[var(--fg)] transition-colors hover:border-[var(--line-strong)]"
        >
          <ArrowLeft className="size-4" />
          {t('common.back')}
        </button>

        <div className="flex min-w-0 items-center gap-2">
          <span
            className="grid size-7 shrink-0 place-items-center rounded-[8px]"
            style={{
              backgroundColor: `${habit.color || '#3b5bdb'}20`,
              color: habit.color || 'var(--accent)',
            }}
          >
            <Icon className="size-4" />
          </span>
          <span className="truncate text-[15px] font-semibold text-[var(--fg)]">{habit.name}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={t('habits.editHabitAria')}
            onClick={onEdit}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button type="button" size="sm" onClick={onCheckin}>
            <Plus className="size-3.5" />
            {t('habits.checkinLabel')}
          </Button>
        </div>
      </div>

      {/* Current week 7-day color indicator strip */}
      {stats && (
        <Panel className="grid grid-cols-7 gap-1 px-2.5 py-2.5 text-center">
          {stats.week_dates.map((d) => {
            const isToday = d.date === todayKey;
            const dayNum = Number(d.date.slice(8, 10));
            return (
              <div key={d.date} className="flex flex-col items-center gap-1">
                <div
                  className={cn(
                    'grid size-8 place-items-center rounded-full font-mono text-[12.5px] font-semibold tabular-nums',
                    d.colors.length > 0
                      ? 'text-white'
                      : isToday
                        ? 'border border-[var(--accent)] text-[var(--accent)]'
                        : 'text-[var(--muted)]',
                  )}
                  style={
                    d.colors.length > 0
                      ? { backgroundColor: d.colors[0] }
                      : undefined
                  }
                >
                  {dayNum}
                </div>
                <div className="flex h-1.5 items-center gap-0.5">
                  {d.colors.slice(0, 3).map((c, idx) => (
                    <span
                      key={idx}
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </Panel>
      )}

      {/* Range selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          ariaLabel={t('history.rangeAria')}
          value={range}
          onChange={(r) => setRange(r)}
          fullWidth
          className="w-full sm:w-auto"
          options={[
            { value: 'day', label: t('habits.rangeDay') },
            { value: 'week', label: t('habits.rangeWeek') },
            { value: 'month', label: t('habits.rangeMonth') },
            { value: 'year', label: t('habits.rangeYear') },
            { value: 'all', label: t('habits.rangeAll') },
          ]}
        />
        {range !== 'all' && (
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
            <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--fg)]">
              {rangeTitle(range, anchor, stats?.start_date ?? anchor, stats?.end_date ?? anchor)}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setAnchor(todayKey)}
              >
                {t('common.today')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                aria-label={t('calendar.prevPeriod')}
                onClick={() => setAnchor((a) => shiftAnchor(a, range, -1))}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                aria-label={t('calendar.nextPeriod')}
                onClick={() => setAnchor((a) => shiftAnchor(a, range, 1))}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {statsQuery.isPending && !stats ? (
        <TaskListSkeleton rows={4} />
      ) : statsQuery.error && !stats ? (
        <p role="alert" className="text-[13px] text-[var(--error)]">
          {formatUserError(statsQuery.error)}
        </p>
      ) : stats ? (
        <>
          {/* KPI strip */}
          <Panel className="grid grid-cols-3 divide-x divide-[var(--line-2)] py-3 text-center">
            <div>
              <div className="font-mono text-[20px] font-bold tabular-nums text-[var(--fg)]">
                {stats.days}
                <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">
                  {t('common.dayUnit')}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">{t('habits.statDays')}</div>
            </div>
            <div>
              <div className="font-mono text-[20px] font-bold tabular-nums text-[var(--fg)]">
                {stats.logs}
                <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">
                  {t('common.timesUnit')}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">{t('habits.statLogs')}</div>
            </div>
            <div>
              <div className="font-mono text-[20px] font-bold tabular-nums text-[var(--fg)]">
                {stats.avg_interval > 0 ? stats.avg_interval.toFixed(1) : '—'}
                {stats.avg_interval > 0 && (
                  <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">
                    {t('habits.daysPerLog')}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">
                {t('habits.statAvgFreq')}
              </div>
            </div>
          </Panel>

          {/* Subproject proportion donut */}
          {stats.subprojects.length > 0 && (
            <Panel className="space-y-3 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-[var(--fg)]">
                  {t('habits.subprojectShare')}
                </span>
                <SegmentedTabs
                  ariaLabel={t('habits.shareDimensionAria')}
                  value={shareMode}
                  onChange={setShareMode}
                  options={[
                    { value: 'count', label: t('habits.byCount') },
                    { value: 'value', label: t('habits.byValue') },
                  ]}
                />
              </div>
              <DonutChart subprojects={stats.subprojects} mode={shareMode} />
            </Panel>
          )}

          {/* Per-subproject bar charts */}
          {stats.subprojects.some((sp) => sp.series.length > 0) && (
            <div className="space-y-2.5">
              {stats.subprojects.map((sp) => (
                <SubprojectBarChart key={sp.id} sp={sp} />
              ))}
            </div>
          )}

          {/* Annual multi-color heatmap */}
          <AnnualHeatmap
            year={year}
            heatmap={stats.heatmap}
            subprojects={stats.subprojects}
            onYearChange={setYear}
          />
        </>
      ) : null}
    </div>
  );
}
