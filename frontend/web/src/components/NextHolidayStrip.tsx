import type { HolidayBreak } from '@today/shared';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

function shortMonthDay(iso: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[1])}/${Number(m[2])}`;
}

/**
 * Restrained single-line countdown strip showing the next statutory holiday break.
 * Renders nothing when no holiday payload is available.
 */
export function NextHolidayStrip({
  holiday,
  className,
}: {
  holiday?: HolidayBreak | null;
  className?: string;
}) {
  const { t } = useI18n();
  if (!holiday) return null;

  const range =
    holiday.start_date === holiday.end_date
      ? shortMonthDay(holiday.start_date)
      : `${shortMonthDay(holiday.start_date)} – ${shortMonthDay(holiday.end_date)}`;

  const label = holiday.active
    ? t('holiday.active', { name: holiday.name, days: holiday.days_count, range })
    : t('holiday.upcoming', {
        name: holiday.name,
        days: holiday.days_count,
        until: holiday.days_until,
      });

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 rounded-[10px] border border-[var(--line-2)] bg-[var(--surface)] px-3 py-1.5 text-[12px] text-[var(--fg-2)]',
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            holiday.active ? 'bg-[var(--success)]' : 'bg-[var(--accent)]',
          )}
        />
        <span className="truncate font-medium text-[var(--fg)]">{label}</span>
      </span>
      {!holiday.active && (
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted)]">
          {range}
        </span>
      )}
    </div>
  );
}
