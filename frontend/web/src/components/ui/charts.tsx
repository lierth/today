import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { translate, useI18n } from '@/lib/i18n';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smoothly rolls numeric KPI counters using rAF + cubic ease-out while respecting reduced-motion.
 */
export function AnimatedNumber({
  value,
  suffix = '',
  durationMs = 340,
  className,
}: {
  value: number;
  suffix?: string;
  durationMs?: number;
  className?: string;
}) {
  const target = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState(() => Math.round(target));
  const fromRef = useRef(target);

  useEffect(() => {
    const startVal = fromRef.current;
    if (
      startVal === target ||
      durationMs <= 0 ||
      prefersReducedMotion() ||
      typeof requestAnimationFrame !== 'function'
    ) {
      fromRef.current = target;
      setDisplay(Math.round(target));
      return;
    }

    let rafId = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - (1 - p) ** 3;
      const cur = startVal + (target - startVal) * eased;
      fromRef.current = cur;
      setDisplay(Math.round(cur));
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        fromRef.current = target;
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [target, durationMs]);

  return (
    <span className={cn('tabular-nums', className)}>
      {display}
      {suffix}
    </span>
  );
}

function resamplePoints(
  pts: Array<{ x: number; y: number }>,
  count: number,
): Array<{ x: number; y: number }> {
  if (pts.length === 0 || count <= 0) return [];
  if (pts.length === 1) return Array.from({ length: count }, () => ({ ...pts[0]! }));
  if (pts.length === count) return pts;
  return Array.from({ length: count }, (_, i) => {
    const pos = count === 1 ? 0 : (i / (count - 1)) * (pts.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(pts.length - 1, lo + 1);
    const f = pos - lo;
    return {
      x: pts[lo]!.x + (pts[hi]!.x - pts[lo]!.x) * f,
      y: pts[lo]!.y + (pts[hi]!.y - pts[lo]!.y) * f,
    };
  });
}

export interface TrendPoint {
  label: string;
  value: number;
  subLabel?: string;
}

export interface RateBarPoint {
  label: string;
  /** Completion rate in percentage (0..100). */
  rate: number;
  subLabel?: string;
}

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color: string;
}

export interface WeekRingPoint {
  date: string;
  weekday: string;
  done: number;
  total: number;
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  let d = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function shouldShowXAxisLabel(index: number, total: number): boolean {
  if (total <= 8) return true;
  const last = total - 1;
  if (index === 0 || index === last) return true;
  const step = Math.ceil(total / 6);
  const minTailGap = Math.max(2, Math.ceil(step / 2));
  return index % step === 0 && last - index >= minTailGap;
}

/**
 * Pure SVG smooth trend line chart with subtle gradient area fill and hover tooltip.
 */
export function TrendLineChart({
  data,
  color = 'var(--accent)',
  emptyText = translate('charts.emptyTrend'),
  className,
}: {
  data: TrendPoint[];
  color?: string;
  emptyText?: string;
  className?: string;
}) {
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [animPts, setAnimPts] = useState<Array<{ x: number; y: number }> | null>(null);
  const prevPtsRef = useRef<Array<{ x: number; y: number }> | null>(null);
  const prevSigRef = useRef<string>('');

  const width = 420;
  const height = 168;
  const padL = 28;
  const padR = 14;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const maxVal = Math.max(4, ...data.map((d) => d.value));

  const pts = useMemo(
    () =>
      data.map((d, i) => ({
        x: data.length === 1 ? padL + innerW / 2 : padL + (i / (data.length - 1)) * innerW,
        y: padT + innerH - (d.value / maxVal) * innerH,
        ...d,
      })),
    [data, innerH, innerW, maxVal],
  );
  const dataSig = useMemo(() => data.map((d) => `${d.label}:${d.value}`).join('|'), [data]);

  useEffect(() => {
    const target = pts.map(({ x, y }) => ({ x, y }));
    if (target.length === 0) {
      prevPtsRef.current = null;
      prevSigRef.current = '';
      setAnimPts(null);
      return;
    }
    const prev = prevPtsRef.current;
    if (!prev || prevSigRef.current === dataSig) {
      prevPtsRef.current = target;
      prevSigRef.current = dataSig;
      setAnimPts(null);
      return;
    }
    prevSigRef.current = dataSig;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      prevPtsRef.current = target;
      setAnimPts(null);
      return;
    }

    const count = Math.max(prev.length, target.length);
    const fromR = resamplePoints(prev, count);
    const toR = resamplePoints(target, count);
    let rafId = 0;
    const t0 = performance.now();
    const duration = 320;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - (1 - p) ** 3;
      const frame = toR.map((tp, idx) => ({
        x: fromR[idx]!.x + (tp.x - fromR[idx]!.x) * eased,
        y: fromR[idx]!.y + (tp.y - fromR[idx]!.y) * eased,
      }));
      prevPtsRef.current = frame;
      setAnimPts(p < 1 ? frame : null);
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevPtsRef.current = target;
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [dataSig, pts]);

  if (data.length === 0) {
    return (
      <div
        className={cn(
          'flex h-[168px] items-center justify-center text-[12.5px] text-[var(--muted)]',
          className,
        )}
      >
        {emptyText}
      </div>
    );
  }

  const drawPts = animPts && animPts.length > 0 ? animPts : pts;
  const linePath = buildSmoothPath(drawPts);
  const areaPath =
    drawPts.length > 0
      ? `${linePath} L ${drawPts[drawPts.length - 1]!.x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${drawPts[0]!.x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : '';

  const ticks = [0, 0.5, 1].map((t) => ({
    y: padT + innerH * (1 - t),
    label: Math.round(maxVal * t),
  }));

  const active = hoverIdx !== null ? pts[hoverIdx] : null;

  return (
    <div className={cn('relative w-full select-none', className)}>
      {active && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-[7px] border border-[var(--line-strong)] bg-[var(--popover-bg)] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--fg)] shadow-[var(--shadow-card)] tabular-nums"
          style={{ left: `${Math.min(86, Math.max(14, (active.x / width) * 100))}%` }}
        >
          <span className="text-[var(--muted)]">{active.subLabel || active.label}</span>
          <span className="ml-1.5 font-mono font-semibold text-[var(--accent)]">
            {active.value}
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-[168px] w-full overflow-visible"
        role="img"
        aria-label={translate('charts.trendAria')}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.24" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {ticks.map((tk) => (
          <g key={tk.label}>
            <line
              x1={padL}
              y1={tk.y}
              x2={width - padR}
              y2={tk.y}
              stroke="var(--line-2)"
              strokeDasharray="3 3"
            />
            <text
              x={padL - 6}
              y={tk.y + 3.5}
              textAnchor="end"
              fill="var(--muted)"
              fontSize="10"
              className="font-mono tabular-nums"
            >
              {tk.label}
            </text>
          </g>
        ))}

        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {active && (
          <line
            x1={active.x}
            y1={padT}
            x2={active.x}
            y2={padT + innerH}
            stroke={color}
            strokeOpacity="0.32"
            strokeDasharray="2 2"
          />
        )}

        {pts.map((p, i) => {
          const isHovered = hoverIdx === i;
          const showLabel = shouldShowXAxisLabel(i, pts.length);
          return (
            <g
              key={`${p.label}-${i}`}
              onMouseEnter={() => setHoverIdx(i)}
              onFocus={() => setHoverIdx(i)}
            >
              <rect
                x={p.x - innerW / Math.max(pts.length, 4) / 2}
                y={padT - 4}
                width={innerW / Math.max(pts.length, 4)}
                height={innerH + 16}
                fill="transparent"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={isHovered ? 4.5 : pts.length <= 14 ? 2.8 : 0}
                fill="var(--surface)"
                stroke={color}
                strokeWidth="2"
              />
              {showLabel && (
                <text
                  x={p.x}
                  y={height - 8}
                  textAnchor="middle"
                  fill={isHovered ? 'var(--fg)' : 'var(--muted)'}
                  fontSize="10"
                  className="font-mono tabular-nums"
                >
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Pure SVG 0-100% completion rate thin bar chart with track rails and hover tooltip.
 */
export function RateBarChart({
  data,
  color = 'var(--accent)',
  emptyText = translate('charts.emptyRate'),
  className,
}: {
  data: RateBarPoint[];
  color?: string;
  emptyText?: string;
  className?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div
        className={cn(
          'flex h-[168px] items-center justify-center text-[12.5px] text-[var(--muted)]',
          className,
        )}
      >
        {emptyText}
      </div>
    );
  }

  const width = 420;
  const height = 168;
  const padL = 32;
  const padR = 12;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const slotW = innerW / data.length;
  const barW = Math.min(20, Math.max(6, slotW * 0.48));
  const active = hoverIdx !== null ? data[hoverIdx] : null;
  const activeX = hoverIdx !== null ? padL + slotW * hoverIdx + slotW / 2 : 0;

  return (
    <div className={cn('relative w-full select-none', className)}>
      {active && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-[7px] border border-[var(--line-strong)] bg-[var(--popover-bg)] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--fg)] shadow-[var(--shadow-card)] tabular-nums"
          style={{ left: `${Math.min(86, Math.max(14, (activeX / width) * 100))}%` }}
        >
          <span className="text-[var(--muted)]">{active.subLabel || active.label}</span>
          <span className="ml-1.5 font-mono font-semibold text-[var(--fg)]">
            {Math.round(active.rate)}%
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-[168px] w-full overflow-visible"
        role="img"
        aria-label={translate('charts.rateAria')}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {[0, 50, 100].map((v) => {
          const y = padT + innerH * (1 - v / 100);
          return (
            <g key={v}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="var(--line-2)"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 5}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--muted)"
                fontSize="10"
                className="font-mono tabular-nums"
              >
                {v}%
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const clamped = Math.max(0, Math.min(100, d.rate));
          const cx = padL + slotW * i + slotW / 2;
          const x = cx - barW / 2;
          const fillH = (clamped / 100) * innerH;
          const isHovered = hoverIdx === i;
          const showLabel = shouldShowXAxisLabel(i, data.length);
          const barColor = clamped >= 100 ? 'var(--success)' : color;
          return (
            <g key={`${d.label}-${i}`} onMouseEnter={() => setHoverIdx(i)}>
              <rect
                x={padL + slotW * i}
                y={padT - 4}
                width={slotW}
                height={innerH + 16}
                fill="transparent"
              />
              <rect
                x={x}
                y={padT}
                width={barW}
                height={innerH}
                rx={barW / 2}
                fill="var(--pill)"
                opacity={isHovered ? 0.95 : 0.65}
              />
              {fillH > 0 && (
                <rect
                  x={x}
                  y={padT + innerH - fillH}
                  width={barW}
                  height={fillH}
                  rx={barW / 2}
                  fill={barColor}
                  opacity={isHovered ? 1 : 0.9}
                  className="transition-[height,y,fill,opacity] duration-[340ms] ease-[var(--ease-out)] motion-reduce:transition-none"
                  style={{ transitionDelay: `${Math.min(i * 16, 160)}ms` }}
                />
              )}
              {showLabel && (
                <text
                  x={cx}
                  y={height - 8}
                  textAnchor="middle"
                  fill={isHovered ? 'var(--fg)' : 'var(--muted)'}
                  fontSize="10"
                  className="font-mono tabular-nums"
                >
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Pure SVG donut ring chart with centered metric and right-side legend list.
 */
export function DonutChart({
  slices,
  centerValue,
  centerLabel,
  emptyText = translate('charts.emptyData'),
  className,
}: {
  slices: DonutSlice[];
  centerValue?: ReactNode;
  centerLabel?: string;
  emptyText?: string;
  className?: string;
}) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const nonZero = slices.filter((s) => s.value > 0);

  const size = 124;
  const stroke = 14;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;

  let offset = 0;
  const segments = nonZero.map((s) => {
    const ratio = total > 0 ? s.value / total : 0;
    const len = ratio * circumference;
    const seg = { ...s, ratio, len, offset };
    offset += len;
    return seg;
  });

  const displayValue = centerValue !== undefined ? centerValue : total;

  return (
    <div className={cn('flex flex-col items-center gap-4 sm:flex-row sm:items-center', className)}>
      <div className="relative size-[124px] shrink-0">
        <svg viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90" role="img" aria-label={translate('charts.donutAria')}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--pill)"
            strokeWidth={stroke}
          />
          {segments.map((seg) => (
            <circle
              key={seg.id}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={seg.color}
              strokeWidth={hoverId === seg.id ? stroke + 2 : stroke}
              strokeDasharray={`${Math.max(0, seg.len - (segments.length > 1 ? 1.5 : 0))} ${circumference}`}
              strokeDashoffset={-seg.offset}
              className="transition-[stroke-dasharray,stroke-dashoffset,stroke-width,opacity] duration-[360ms] ease-[var(--ease-out)] motion-reduce:transition-none"
              opacity={hoverId && hoverId !== seg.id ? 0.45 : 1}
              onMouseEnter={() => setHoverId(seg.id)}
              onMouseLeave={() => setHoverId(null)}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-[20px] leading-none font-bold tracking-[-0.03em] text-[var(--fg)] tabular-nums">
            {total > 0 ? displayValue : '—'}
          </span>
          {centerLabel && (
            <span className="mt-1 text-[10.5px] font-medium text-[var(--muted)]">
              {total > 0 ? centerLabel : emptyText}
            </span>
          )}
        </div>
      </div>

      <ul className="w-full min-w-0 flex-1 space-y-1.5">
        {slices.length === 0 ? (
          <li className="text-[12.5px] text-[var(--muted)]">{emptyText}</li>
        ) : (
          slices.map((s) => {
            const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
            const active = hoverId === s.id;
            return (
              <li
                key={s.id}
                onMouseEnter={() => setHoverId(s.id)}
                onMouseLeave={() => setHoverId(null)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-[6px] px-1.5 py-0.5 text-[12px] transition-colors',
                  active && 'bg-[var(--surface-2)]',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="truncate text-[var(--fg-2)]">{s.label}</span>
                </span>
                <span className="shrink-0 font-mono text-[11.5px] font-medium text-[var(--fg)] tabular-nums">
                  {s.value}
                  <span className="ml-1 text-[var(--muted)]">{pct}%</span>
                </span>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}

const WEEKDAY_SHORT_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;
const WEEKDAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatRingWeekday(date: string, fallback: string, locale: 'zh' | 'en'): string {
  const d = new Date(`${date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return fallback;
  return (locale === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_ZH)[d.getDay()] ?? fallback;
}

/**
 * Row of 7 compact daily progress rings (for weekly habit completion and HabitsPage header).
 */
export function WeekProgressRings({
  days,
  selectedDate,
  onSelect,
  className,
}: {
  days: WeekRingPoint[];
  selectedDate?: string | null;
  onSelect?: (date: string) => void;
  className?: string;
}) {
  const { locale } = useI18n();
  const size = 34;
  const stroke = 3;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;

  return (
    <div className={cn('grid grid-cols-7 gap-1.5', className)}>
      {days.map((d) => {
        const ratio = d.total > 0 ? Math.min(1, d.done / d.total) : 0;
        const complete = d.total > 0 && d.done >= d.total;
        const isSelected = selectedDate === d.date;
        const dayNum = d.date.slice(-2).replace(/^0/, '');
        const interactive = Boolean(onSelect);
        const content = (
          <>
            <span
              className={cn(
                'text-[10.5px] font-medium',
                isSelected ? 'text-[var(--accent)]' : 'text-[var(--muted)]',
              )}
            >
              {formatRingWeekday(d.date, d.weekday, locale)}
            </span>
            <span className="relative grid size-[34px] place-items-center">
              <svg viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90" aria-hidden>
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke="var(--pill)"
                  strokeWidth={stroke}
                />
                {ratio > 0 && (
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke={complete ? 'var(--success)' : 'var(--accent)'}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference * (1 - ratio)}
                    className="transition-[stroke-dashoffset,stroke] duration-200"
                  />
                )}
              </svg>
              {complete ? (
                <Check className="absolute size-3.5 stroke-[2.6] text-[var(--success)]" />
              ) : (
                <span
                  className={cn(
                    'absolute font-mono text-[11px] font-semibold tabular-nums',
                    isSelected ? 'text-[var(--accent)]' : 'text-[var(--fg-2)]',
                  )}
                >
                  {dayNum}
                </span>
              )}
            </span>
          </>
        );

        return interactive ? (
          <button
            key={d.date}
            type="button"
            aria-label={translate('charts.habitDayAria', { date: d.date, done: d.done, total: d.total })}
            aria-pressed={isSelected}
            onClick={() => onSelect?.(d.date)}
            className={cn(
              'flex flex-col items-center gap-1 rounded-[10px] py-1.5 transition-colors',
              isSelected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-2)]',
            )}
          >
            {content}
          </button>
        ) : (
          <div
            key={d.date}
            aria-label={translate('charts.habitDayAria', { date: d.date, done: d.done, total: d.total })}
            className="flex flex-col items-center gap-1 rounded-[10px] py-1.5"
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}
