import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatIntlDate } from '@/lib/date';
import { isoDate } from '@/lib/schedule';
import { useI18n } from '@/lib/i18n';
import { useIsMobile } from '@/lib/useIsMobile';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

export interface DatePickerPreset {
  label: string;
  value: string;
}

export interface DatePickerProps {
  /** Selected date in `YYYY-MM-DD` format. */
  value: string;
  /** Called with the newly chosen `YYYY-MM-DD` date string. */
  onChange: (next: string) => void;
  /** Accessible label for the trigger and dialog. */
  ariaLabel?: string;
  /** Placeholder text when `value` is empty. */
  placeholder?: string;
  /** Inclusive upper bound (`YYYY-MM-DD`); later dates are disabled. */
  maxDate?: string;
  /** Inclusive lower bound (`YYYY-MM-DD`); earlier dates are disabled. */
  minDate?: string;
  /** Quick preset buttons rendered in the footer. Defaults to Today. */
  quickPresets?: DatePickerPreset[];
  className?: string;
  disabled?: boolean;
}

const WEEKDAY_KEYS = [
  'calendar.weekday.0',
  'calendar.weekday.1',
  'calendar.weekday.2',
  'calendar.weekday.3',
  'calendar.weekday.4',
  'calendar.weekday.5',
  'calendar.weekday.6',
] as const;
const EN_MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDateKey(key: string): { year: number; month: number; day: number } | null {
  if (!DATE_KEY_RE.test(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { year: y, month: m, day: d };
}

function formatDateKey(year: number, month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function isOutOfRange(key: string, minDate?: string, maxDate?: string): boolean {
  if (minDate && key < minDate) return true;
  if (maxDate && key > maxDate) return true;
  return false;
}

function isYearDisabled(year: number, minDate?: string, maxDate?: string): boolean {
  if (minDate && `${year}-12-31` < minDate) return true;
  if (maxDate && `${year}-01-01` > maxDate) return true;
  return false;
}

function isMonthDisabled(
  year: number,
  month: number,
  minDate?: string,
  maxDate?: string,
): boolean {
  const last = daysInMonth(year, month);
  if (minDate && formatDateKey(year, month, last) < minDate) return true;
  if (maxDate && formatDateKey(year, month, 1) > maxDate) return true;
  return false;
}

function buildMonthGrid(
  year: number,
  month: number,
): Array<{ key: string; day: number; inMonth: boolean }> {
  const firstDay = new Date(year, month - 1, 1);
  // Monday-first offset (0 = Mon, 6 = Sun).
  const leading = (firstDay.getDay() + 6) % 7;
  const currentTotal = daysInMonth(year, month);
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevTotal = daysInMonth(prevYear, prevMonth);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const cells: Array<{ key: string; day: number; inMonth: boolean }> = [];
  for (let i = leading - 1; i >= 0; i -= 1) {
    const day = prevTotal - i;
    cells.push({ key: formatDateKey(prevYear, prevMonth, day), day, inMonth: false });
  }
  for (let day = 1; day <= currentTotal; day += 1) {
    cells.push({ key: formatDateKey(year, month, day), day, inMonth: true });
  }
  const remaining = 42 - cells.length;
  for (let day = 1; day <= remaining; day += 1) {
    cells.push({ key: formatDateKey(nextYear, nextMonth, day), day, inMonth: false });
  }
  return cells;
}

export function DatePickerPanel({
  value,
  todayKey,
  minDate,
  maxDate,
  presets,
  hideFooter = false,
  onSelect,
  onClose,
}: {
  value: string;
  todayKey: string;
  minDate?: string;
  maxDate?: string;
  presets: DatePickerPreset[];
  hideFooter?: boolean;
  onSelect: (next: string) => void;
  onClose: () => void;
}) {
  const initialParsed = parseDateKey(value) ?? parseDateKey(todayKey)!;
  const [viewYear, setViewYear] = useState(initialParsed.year);
  const [viewMonth, setViewMonth] = useState(initialParsed.month);
  const { t, locale, intlLocale } = useI18n();
  const headingLabel = useMemo(() => {
    if (locale === 'en') {
      return formatIntlDate(
        intlLocale,
        { year: 'numeric', month: 'long' },
        new Date(viewYear, viewMonth - 1, 1),
      );
    }
    return t('datePicker.yearMonth', { year: viewYear, month: viewMonth });
  }, [intlLocale, locale, t, viewMonth, viewYear]);
  const [mode, setMode] = useState<'days' | 'yearMonth'>('days');
  const activeYearRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const parsed = parseDateKey(value);
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [value]);

  useEffect(() => {
    if (mode !== 'yearMonth') return;
    activeYearRef.current?.scrollIntoView?.({ block: 'center' });
  }, [mode]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const years = useMemo(() => {
    const todayYear = parseDateKey(todayKey)?.year ?? viewYear;
    const minYear = parseDateKey(minDate ?? '')?.year ?? Math.min(1940, viewYear - 30);
    const maxYear =
      parseDateKey(maxDate ?? '')?.year ?? Math.max(todayYear + 20, viewYear + 20);
    const list: number[] = [];
    for (let y = minYear; y <= maxYear; y += 1) list.push(y);
    return list;
  }, [minDate, maxDate, todayKey, viewYear]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth() + 1);
  };

  const canGoPrevMonth = !isMonthDisabled(
    viewMonth === 1 ? viewYear - 1 : viewYear,
    viewMonth === 1 ? 12 : viewMonth - 1,
    minDate,
    maxDate,
  );
  const canGoNextMonth = !isMonthDisabled(
    viewMonth === 12 ? viewYear + 1 : viewYear,
    viewMonth === 12 ? 1 : viewMonth + 1,
    minDate,
    maxDate,
  );

  return (
    <div className="flex flex-col gap-3 select-none">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setMode((m) => (m === 'days' ? 'yearMonth' : 'days'))}
          aria-expanded={mode === 'yearMonth'}
          aria-label={
            mode === 'days' ? t('datePicker.toggleYearMonth') : t('datePicker.backToCalendar')
          }
          className="inline-flex h-8 items-center gap-1 rounded-[8px] px-2 text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)] active:opacity-75"
        >
          <span className="tabular-nums">{headingLabel}</span>
          <ChevronDown
            className={cn(
              'size-4 text-[var(--muted)] transition-transform duration-150',
              mode === 'yearMonth' && 'rotate-180 text-[var(--accent)]',
            )}
          />
        </button>

        {mode === 'days' ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t('datePicker.prevMonth')}
              disabled={!canGoPrevMonth}
              onClick={() => shiftMonth(-1)}
              className="grid size-8 place-items-center rounded-[8px] text-[var(--fg-2)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t('datePicker.nextMonth')}
              disabled={!canGoNextMonth}
              onClick={() => shiftMonth(1)}
              className="grid size-8 place-items-center rounded-[8px] text-[var(--fg-2)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setMode('days')}
            className="h-8 rounded-[8px] px-2.5 text-[12.5px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)]"
          >
            {t('common.back')}
          </button>
        )}
      </div>

      {/* Body */}
      {mode === 'days' ? (
        <div className="space-y-1">
          <div className="grid grid-cols-7 text-center">
            {WEEKDAY_KEYS.map((key, idx) => (
              <span
                key={key}
                className={cn(
                  'py-1 text-[11.5px] font-medium',
                  idx >= 5 ? 'text-[var(--accent)]/80' : 'text-[var(--muted)]',
                )}
              >
                {t(key)}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-y-0.5" role="grid" aria-label={headingLabel}>
            {cells.map((cell) => {
              const selected = cell.key === value;
              const isToday = cell.key === todayKey;
              const disabled = isOutOfRange(cell.key, minDate, maxDate);
              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={disabled}
                  aria-label={cell.key}
                  aria-pressed={selected}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => {
                    const parsed = parseDateKey(cell.key);
                    if (parsed) {
                      setViewYear(parsed.year);
                      setViewMonth(parsed.month);
                    }
                    onSelect(cell.key);
                  }}
                  className={cn(
                    'mx-auto grid size-9 place-items-center rounded-full text-[13px] tabular-nums transition-colors duration-100',
                    selected
                      ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)]'
                      : isToday
                        ? 'border border-[var(--accent-line)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                        : cell.inMonth
                          ? 'text-[var(--fg)] hover:bg-[var(--surface-2)]'
                          : 'text-[var(--faint)] hover:bg-[var(--surface-2)] hover:text-[var(--fg-2)]',
                    disabled && 'pointer-events-none opacity-35',
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">
              {t('datePicker.yearLabel')}
            </div>
            <div
              className="grid max-h-[140px] grid-cols-4 gap-1.5 overflow-y-auto pr-0.5"
              role="group"
              aria-label={t('datePicker.selectYear')}
            >
              {years.map((y) => {
                const active = y === viewYear;
                const disabled = isYearDisabled(y, minDate, maxDate);
                return (
                  <button
                    key={y}
                    ref={active ? activeYearRef : undefined}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => setViewYear(y)}
                    className={cn(
                      'h-8 rounded-[8px] text-[12.5px] font-medium tabular-nums transition-colors',
                      active
                        ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)]'
                        : 'bg-[var(--surface-2)] text-[var(--fg-2)] hover:bg-[var(--pill-hover)] hover:text-[var(--fg)]',
                      disabled && 'pointer-events-none opacity-35',
                    )}
                  >
                    {y}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-[var(--line-2)] pt-2.5">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">
              {t('datePicker.monthLabel')}
            </div>
            <div
              className="grid grid-cols-4 gap-1.5"
              role="group"
              aria-label={t('datePicker.selectMonth')}
            >
              {MONTHS.map((m) => {
                const active = m === viewMonth;
                const disabled = isMonthDisabled(viewYear, m, minDate, maxDate);
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => {
                      setViewMonth(m);
                      setMode('days');
                    }}
                    className={cn(
                      'h-8 rounded-[8px] text-[12.5px] font-medium tabular-nums transition-colors',
                      active
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] ring-1 ring-inset ring-[var(--accent-line)]'
                        : 'bg-[var(--surface-2)] text-[var(--fg-2)] hover:bg-[var(--pill-hover)] hover:text-[var(--fg)]',
                      disabled && 'pointer-events-none opacity-35',
                    )}
                  >
                    {locale === 'en'
                      ? EN_MONTH_SHORT[m - 1]
                      : t('datePicker.monthChip', { month: m })}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      {!hideFooter && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--line-2)] pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((preset) => {
              const disabled = isOutOfRange(preset.value, minDate, maxDate);
              const active = preset.value === value;
              return (
                <button
                  key={`${preset.label}-${preset.value}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelect(preset.value)}
                  className={cn(
                    'h-7 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors',
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'bg-[var(--surface-2)] text-[var(--fg-2)] hover:bg-[var(--pill-hover)] hover:text-[var(--fg)]',
                    disabled && 'pointer-events-none opacity-35',
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-7 shrink-0 rounded-[7px] px-2 text-[12px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
          >
            {t('common.close')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Dual-theme responsive date picker that replaces native `<input type="date">`.
 * Uses a floating Popover on desktop (`>=768px`) and a centered Dialog card on mobile (`<768px`)
 * so it never clips inside bottom Sheets.
 */
export function DatePicker({
  value,
  onChange,
  ariaLabel,
  placeholder,
  maxDate,
  minDate,
  quickPresets,
  className,
  disabled,
}: DatePickerProps) {
  const { t } = useI18n();
  const resolvedAriaLabel = ariaLabel ?? t('common.selectDate');
  const resolvedPlaceholder = placeholder ?? t('common.selectDate');
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const todayKey = isoDate(new Date());

  const presets = useMemo<DatePickerPreset[]>(
    () => quickPresets ?? [{ label: t('common.today'), value: todayKey }],
    [quickPresets, t, todayKey],
  );

  const handleSelect = (next: string) => {
    if (isOutOfRange(next, minDate, maxDate)) return;
    onChange(next);
    setOpen(false);
  };

  const triggerClasses = cn(
    'flex h-9.5 w-full min-w-0 items-center justify-between gap-2 rounded-[9px] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-left text-[13px] text-[var(--fg)] outline-none transition-[border-color,background-color] duration-150 hover:border-[var(--line-strong)] focus-visible:border-[var(--accent)] data-[state=open]:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 md:h-[30px] md:rounded-[var(--radius-control)] md:text-[12.5px]',
    className,
  );

  const triggerContent = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <CalendarDays className="size-3.5 shrink-0 text-[var(--muted)]" />
        <span
          className={cn(
            'truncate font-mono tabular-nums',
            !value && 'font-sans text-[var(--muted)]',
          )}
        >
          {value || resolvedPlaceholder}
        </span>
      </span>
      <ChevronDown
        className={cn(
          'size-3.5 shrink-0 text-[var(--muted)] transition-transform duration-150',
          open && 'rotate-180 text-[var(--fg)]',
        )}
      />
    </>
  );

  if (isMobile) {
    return (
      <>
        <button
          type="button"
          disabled={disabled}
          aria-label={resolvedAriaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-state={open ? 'open' : 'closed'}
          onClick={() => setOpen(true)}
          className={triggerClasses}
        >
          {triggerContent}
        </button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            mobileMode="center"
            showCloseButton={false}
            aria-describedby={undefined}
            className="w-[min(336px,calc(100vw-24px))] max-w-none gap-0 rounded-[20px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-4 shadow-[var(--shadow-dialog)]"
          >
            <DialogTitle className="sr-only">{resolvedAriaLabel}</DialogTitle>
            <DatePickerPanel
              value={value}
              todayKey={todayKey}
              minDate={minDate}
              maxDate={maxDate}
              presets={presets}
              onSelect={handleSelect}
              onClose={() => setOpen(false)}
            />
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={resolvedAriaLabel}
          aria-haspopup="dialog"
          className={triggerClasses}
        >
          {triggerContent}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[308px] rounded-[16px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-3.5 shadow-[var(--shadow-popover)]"
      >
        <DatePickerPanel
          value={value}
          todayKey={todayKey}
          minDate={minDate}
          maxDate={maxDate}
          presets={presets}
          onSelect={handleSelect}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
