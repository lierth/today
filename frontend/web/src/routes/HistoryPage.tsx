import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart3, ChevronLeft, ChevronRight, Flame, History } from 'lucide-react';
import type { StatsRange } from '@today/shared';
import { ItemGroups } from '@/components/ItemGroups';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import {
  AnimatedNumber,
  DonutChart,
  RateBarChart,
  TrendLineChart,
  WeekProgressRings,
  type DonutSlice,
} from '@/components/ui/charts';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Skeleton, TaskListSkeleton } from '@/components/ui/skeleton';
import { formatUserError } from '@/lib/api';
import { useI18n, type TranslateFn } from '@/lib/i18n';
import { PRIORITY_COLOR_VAR } from '@/lib/priority';
import { useHistory, useStats } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { cn } from '@/lib/utils';

type PageTab = 'overview' | 'records';
type TrendGranularity = 'day' | 'week';
type DistDimension = 'category' | 'tag' | 'priority';

const CATEGORY_COLORS = [
  'var(--accent)',
  'var(--success)',
  'var(--warn)',
  'var(--q1)',
  'var(--q4)',
  'var(--muted)',
];

function parseLocalDate(key: string): Date {
  const d = new Date(`${key}T12:00:00`);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function shiftAnchor(anchor: string, range: StatsRange, dir: -1 | 1): string {
  const d = parseLocalDate(anchor);
  if (range === 'day') d.setDate(d.getDate() + dir);
  else if (range === 'week') d.setDate(d.getDate() + dir * 7);
  else d.setMonth(d.getMonth() + dir);
  return isoDate(d);
}

function formatRangeLabel(start: string, end: string, range: StatsRange, t: TranslateFn): string {
  if (!start) return '';
  if (range === 'day') return start.slice(5).replace('-', '/');
  if (range === 'month') {
    return t('common.yearMonthLabel', {
      year: start.slice(0, 4),
      month: Number(start.slice(5, 7)),
    });
  }
  return `${start.slice(5).replace('-', '/')} – ${(end || start).slice(5).replace('-', '/')}`;
}

function DeltaPill({ value, suffix = '' }: { value: number; suffix?: string }) {
  const { t } = useI18n();
  const rounded = Math.round(value);
  if (rounded === 0) {
    return <span className="text-[11.5px] font-medium text-[var(--muted)]">{t('history.sameAsPrev')}</span>;
  }
  const positive = rounded > 0;
  const delta = `${positive ? `+${rounded}` : rounded}${suffix}`;
  return (
    <span
      className={cn(
        'font-mono text-[11.5px] font-semibold tabular-nums',
        positive ? 'text-[var(--success)]' : 'text-[var(--error)]',
      )}
    >
      {t('history.deltaPrev', { delta })}
    </span>
  );
}

/**
 * History & Review: pure SVG overview charts paired with the classic completed log.
 */
export default function HistoryPage({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [tab, setTab] = useState<PageTab>('overview');
  const [range, setRange] = useState<StatsRange>('week');
  const [anchor, setAnchor] = useState(() => isoDate(new Date()));
  const [trendMode, setTrendMode] = useState<TrendGranularity>('day');
  const [distMode, setDistMode] = useState<DistDimension>('category');

  const statsQuery = useStats(range, anchor);
  const history = useHistory();

  const stats = statsQuery.data;
  const todayKey = stats?.today || isoDate(new Date());
  const canStepNext = (stats?.end || anchor) < todayKey;

  const trendLineData = useMemo(() => {
    if (!stats) return [];
    if (trendMode === 'week') {
      return stats.weekly_trend.map((w) => ({
        label: w.label,
        value: w.done,
        subLabel: `${w.label} · ${w.done}/${w.total}`,
      }));
    }
    return stats.daily_trend.map((d) => ({
      label: d.date.slice(5).replace('-', '/'),
      value: d.done,
      subLabel: `${d.date} · ${d.done}/${d.total}`,
    }));
  }, [stats, trendMode]);

  const rateBarData = useMemo(() => {
    if (!stats) return [];
    if (trendMode === 'week') {
      return stats.weekly_trend.map((w) => ({
        label: w.label,
        rate: w.rate,
        subLabel: `${w.label} · ${w.done}/${w.total}`,
      }));
    }
    return stats.daily_trend.map((d) => ({
      label: d.date.slice(5).replace('-', '/'),
      rate: d.rate,
      subLabel: `${d.date} · ${d.done}/${d.total}`,
    }));
  }, [stats, trendMode]);

  const statusSlices = useMemo<DonutSlice[]>(() => {
    if (!stats) return [];
    const sb = stats.status_breakdown;
    return [
      { id: 'on_time', label: t('history.statusOnTime'), value: sb.on_time, color: 'var(--accent)' },
      { id: 'carried', label: t('history.statusCarried'), value: sb.carried, color: 'var(--warn)' },
      { id: 'unscheduled', label: t('history.statusUnscheduled'), value: sb.unscheduled, color: 'var(--q4)' },
      { id: 'open', label: t('history.statusOpen'), value: sb.open, color: 'var(--line-strong)' },
    ];
  }, [stats, t]);

  const distSlices = useMemo<DonutSlice[]>(() => {
    if (!stats) return [];
    if (distMode === 'category') {
      return stats.by_category.map((c, idx) => ({
        id: c.id || `cat-${idx}`,
        label: !c.id || !c.name || c.name === '未分类' ? t('common.uncategorized') : c.name,
        value: c.count,
        color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length]!,
      }));
    }
    if (distMode === 'tag') {
      return stats.by_tag.map((tg, idx) => ({
        id: tg.id || `tag-${idx}`,
        label: tg.name,
        value: tg.count,
        color: tg.color || CATEGORY_COLORS[idx % CATEGORY_COLORS.length]!,
      }));
    }
    return stats.by_priority.map((p) => ({
      id: `p-${p.priority}`,
      label: p.label,
      value: p.count,
      color: PRIORITY_COLOR_VAR[p.priority as 0 | 1 | 2 | 3] ?? 'var(--muted)',
    }));
  }, [stats, distMode, t]);

  const data = history.data;
  const groups = (data?.groups ?? []).filter((group) => (group.Items ?? []).length > 0);
  const delta = (data?.done_this_week ?? 0) - (data?.done_last_week ?? 0);
  const hasHabitsInWeek = (stats?.habit_week ?? []).some((d) => d.total > 0);

  return (
    <div className="flex flex-col gap-4">
      {!embedded ? (
        <PageHeader
          title={t('nav.history')}
          icon={<BarChart3 className="size-5" />}
          actions={
            <SegmentedTabs
              ariaLabel={t('history.viewAria')}
              value={tab}
              onChange={setTab}
              fullWidth
              className="w-full md:w-auto"
              options={[
                { value: 'overview', label: t('history.viewOverview') },
                { value: 'records', label: t('history.viewRecords') },
              ]}
            />
          }
        />
      ) : (
        <div
          role="tablist"
          aria-label={t('history.viewAria')}
          className="flex items-center gap-5 border-b border-[var(--line-2)]"
        >
          {(
            [
              { value: 'overview', label: t('history.viewOverview') },
              { value: 'records', label: t('history.viewRecords') },
            ] as const
          ).map((opt) => {
            const active = tab === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(opt.value)}
                className={cn(
                  'relative -mb-px pb-2 text-[13px] font-medium transition-colors',
                  active
                    ? 'border-b-2 border-[var(--accent)] font-semibold text-[var(--fg)]'
                    : 'text-[var(--muted)] hover:text-[var(--fg)]',
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'overview' ? (
        <div key="overview" className="panel-stage space-y-4">
          {/* Summary strip + range controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] font-medium text-[var(--muted)] tabular-nums">
              {stats ? (
                <>
                  <span>
                    <strong className="font-mono text-[var(--fg)]">
                      <AnimatedNumber value={stats.summary.total_open} />
                    </strong>{' '}
                    {t('history.summaryOpen')}
                  </span>
                  <span aria-hidden>·</span>
                  <span>
                    <strong className="font-mono text-[var(--fg)]">
                      <AnimatedNumber value={stats.summary.total_done} />
                    </strong>{' '}
                    {t('history.summaryDone')}
                  </span>
                  <span aria-hidden>·</span>
                  <span>
                    <strong className="font-mono text-[var(--fg)]">
                      <AnimatedNumber value={stats.summary.lists_count} />
                    </strong>{' '}
                    {t('history.summaryLists')}
                  </span>
                  <span aria-hidden>·</span>
                  <span>
                    <strong className="font-mono text-[var(--fg)]">
                      <AnimatedNumber value={stats.summary.active_days} />
                    </strong>{' '}
                    {t('history.summaryActiveDays')}
                  </span>
                </>
              ) : (
                <Skeleton className="h-4 w-52 rounded-full" />
              )}
            </div>

            <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
              <SegmentedTabs
                ariaLabel={t('history.rangeAria')}
                value={range}
                onChange={(next) => {
                  setRange(next);
                  setAnchor(todayKey);
                }}
                options={[
                  { value: 'day', label: t('history.rangeDay') },
                  { value: 'week', label: t('history.rangeWeek') },
                  { value: 'month', label: t('history.rangeMonth') },
                ]}
              />
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label={t('common.prevPage')}
                  onClick={() => setAnchor((cur) => shiftAnchor(cur, range, -1))}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <span className="min-w-[84px] text-center font-mono text-[12px] font-semibold text-[var(--fg-2)] tabular-nums">
                  {stats ? formatRangeLabel(stats.start, stats.end, range, t) : '—'}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label={t('common.nextPage')}
                  disabled={!canStepNext}
                  onClick={() => setAnchor((cur) => shiftAnchor(cur, range, 1))}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>

          {statsQuery.isPending && !stats ? (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Panel key={i} className="space-y-3 p-4">
                  <Skeleton className="h-4 w-28 rounded-full" />
                  <Skeleton className="h-[140px] w-full rounded-[10px]" />
                </Panel>
              ))}
            </div>
          ) : statsQuery.error && !stats ? (
            <InlineAlert>{formatUserError(statsQuery.error)}</InlineAlert>
          ) : stats ? (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {/* 1. Overview KPI */}
              <Panel className="flex flex-col justify-between gap-4 p-4">
                <h2 className="text-[13.5px] font-semibold text-[var(--fg)]">{t('history.periodOverview')}</h2>
                <div className="grid grid-cols-2 divide-x divide-[var(--line-2)]">
                  <div className="space-y-1 pr-4">
                    <div className="text-[11.5px] font-medium text-[var(--muted)]">{t('history.doneCount')}</div>
                    <div className="font-mono text-[28px] leading-none font-bold tracking-[-0.03em] text-[var(--fg)] tabular-nums">
                      <AnimatedNumber value={stats.summary.done_in_range} />
                    </div>
                    <DeltaPill value={stats.summary.done_in_range - stats.summary.prev_done_in_range} />
                  </div>
                  <div className="space-y-1 pl-4">
                    <div className="text-[11.5px] font-medium text-[var(--muted)]">{t('history.completionRate')}</div>
                    <div className="font-mono text-[28px] leading-none font-bold tracking-[-0.03em] text-[var(--accent)] tabular-nums">
                      <AnimatedNumber value={Math.round(stats.summary.completion_rate)} suffix="%" />
                    </div>
                    <DeltaPill
                      value={stats.summary.completion_rate - stats.summary.prev_completion_rate}
                      suffix="%"
                    />
                  </div>
                </div>
              </Panel>

              {/* 2. Completion Status Donut */}
              <Panel className="space-y-3 p-4">
                <h2 className="text-[13.5px] font-semibold text-[var(--fg)]">{t('history.rateDistribution')}</h2>
                <DonutChart
                  slices={statusSlices}
                  centerValue={
                    <AnimatedNumber value={Math.round(stats.summary.completion_rate)} suffix="%" />
                  }
                  centerLabel={t('history.completionRate')}
                  emptyText={t('history.noTasks')}
                />
              </Panel>

              {/* 3. Trend Line (owns shared granularity toggle) */}
              <Panel className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[13.5px] font-semibold text-[var(--fg)]">{t('history.trendTitle')}</h2>
                  <SegmentedTabs
                    ariaLabel={t('history.trendGranularityAria')}
                    value={trendMode}
                    onChange={setTrendMode}
                    options={[
                      { value: 'day', label: t('history.granDay') },
                      { value: 'week', label: t('history.granWeek') },
                    ]}
                  />
                </div>
                <TrendLineChart data={trendLineData} />
              </Panel>

              {/* 4. Completion Rate Bar (shares trendMode granularity) */}
              <Panel className="space-y-3 p-4">
                <h2 className="text-[13.5px] font-semibold text-[var(--fg)]">{t('history.rateTrendTitle')}</h2>
                <RateBarChart data={rateBarData} />
              </Panel>

              {/* 5. Distribution Donut */}
              <Panel className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[13.5px] font-semibold text-[var(--fg)]">{t('history.doneDistribution')}</h2>
                  <SegmentedTabs
                    ariaLabel={t('history.distDimensionAria')}
                    value={distMode}
                    onChange={setDistMode}
                    options={[
                      { value: 'category', label: t('history.distByCategory') },
                      { value: 'tag', label: t('history.distByTag') },
                      { value: 'priority', label: t('history.distByPriority') },
                    ]}
                  />
                </div>
                <DonutChart
                  slices={distSlices}
                  centerValue={distSlices.reduce((sum, s) => sum + s.value, 0)}
                  centerLabel={t('history.summaryDone')}
                  emptyText={t('history.noDone')}
                />
              </Panel>

              {/* 6. Weekly Habits Rings */}
              <Panel className="flex flex-col justify-between gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[13.5px] font-semibold text-[var(--fg)]">{t('history.habitWeekTitle')}</h2>
                  <button
                    type="button"
                    onClick={() => navigate('/habits')}
                    className="text-[12px] font-medium text-[var(--accent)] hover:underline"
                  >
                    {t('history.goCheckin')}
                  </button>
                </div>
                {hasHabitsInWeek ? (
                  <WeekProgressRings days={stats.habit_week} />
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-[10px] bg-[var(--surface-2)] py-6 text-center">
                    <Flame className="size-5 text-[var(--q1)] opacity-75" />
                    <p className="text-[12.5px] text-[var(--muted)]">{t('history.noHabitLogs')}</p>
                    <Button type="button" size="xs" variant="outline" onClick={() => navigate('/habits')}>
                      {t('history.goHabits')}
                    </Button>
                  </div>
                )}
              </Panel>
            </div>
          ) : null}
        </div>
      ) : (
        <div key="records" className="panel-stage space-y-4">
          {data ? (
            <Panel className="overflow-hidden">
              <dl className="grid grid-cols-3 divide-x text-center">
                {[
                  [t('history.thisWeek'), data.done_this_week],
                  [t('history.lastWeek'), data.done_last_week],
                  [t('history.vsLastWeek'), delta === 0 ? t('history.flat') : delta > 0 ? `+${delta}` : delta],
                ].map(([label, value]) => (
                  <div key={String(label)} className="py-3">
                    <dt className="section-title">{label}</dt>
                    <dd className="mt-1 font-mono text-[20px] font-medium tabular-nums">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </Panel>
          ) : history.isPending ? (
            <Panel className="overflow-hidden">
              <div className="grid grid-cols-3 divide-x text-center">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex flex-col items-center gap-2 py-3.5">
                    <Skeleton className="h-3 w-14 rounded-full" />
                    <Skeleton className="h-6 w-10" />
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}

          {history.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-28 rounded-full" />
              <TaskListSkeleton rows={4} />
            </div>
          ) : history.error && !data ? (
            <InlineAlert>{formatUserError(history.error)}</InlineAlert>
          ) : groups.length === 0 ? (
            <EmptyState icon={<History className="size-6" />} title={t('history.emptyRecords')} compact />
          ) : (
            <ItemGroups groups={groups} />
          )}
        </div>
      )}
    </div>
  );
}
