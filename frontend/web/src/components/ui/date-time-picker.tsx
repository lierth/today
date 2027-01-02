import { useState } from 'react';
import { CalendarClock, ChevronDown } from 'lucide-react';
import { isoDate } from '@/lib/schedule';
import { useI18n } from '@/lib/i18n';
import { useIsMobile } from '@/lib/useIsMobile';
import { cn } from '@/lib/utils';
import { TimeColumns } from '../TimePicker';
import { Button } from './button';
import { DatePickerPanel } from './date-picker';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

export interface DateTimePickerProps {
  /** Local date-time string in `YYYY-MM-DDTHH:MM` format, or `""`. */
  value: string;
  /** Called with `YYYY-MM-DDTHH:MM` or `""` when cleared. */
  onChange: (next: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

function splitDateTime(raw: string, fallbackDate: string): {
  date: string;
  hour: string;
  minute: string;
} {
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (m && m[1] && m[2] && m[3]) {
    return { date: m[1], hour: m[2], minute: m[3] };
  }
  const now = new Date();
  const nextHour = new Date(now.getTime() + 3600_000);
  return {
    date: fallbackDate,
    hour: String(nextHour.getHours()).padStart(2, '0'),
    minute: String(Math.floor(nextHour.getMinutes() / 5) * 5).padStart(2, '0'),
  };
}

function formatDisplay(value: string): string {
  const m = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (!m) return '';
  return `${m[1]} ${m[2]}:${m[3]}`;
}

/**
 * Dual-theme responsive date-and-time picker replacing native `<input type="datetime-local">`.
 * Reuses `DatePickerPanel` and `TimeColumns` side-by-side on desktop (`>=768px`)
 * and stacked inside a centered Dialog card on mobile (`<768px`).
 */
export function DateTimePicker({
  value,
  onChange,
  ariaLabel,
  placeholder,
  className,
  disabled,
}: DateTimePickerProps) {
  const { t } = useI18n();
  const resolvedAriaLabel = ariaLabel ?? t('dateTimePicker.ariaLabel');
  const resolvedPlaceholder = placeholder ?? t('dateTimePicker.placeholder');
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const todayKey = isoDate(new Date());
  const [draftDate, setDraftDate] = useState(todayKey);
  const [draftHour, setDraftHour] = useState('09');
  const [draftMinute, setDraftMinute] = useState('00');

  const openPicker = () => {
    const curToday = isoDate(new Date());
    const init = splitDateTime(value, curToday);
    setDraftDate(init.date);
    setDraftHour(init.hour);
    setDraftMinute(init.minute);
    setOpen(true);
  };

  const confirmValue = () => {
    onChange(`${draftDate}T${draftHour}:${draftMinute}`);
    setOpen(false);
  };

  const clearValue = () => {
    onChange('');
    setOpen(false);
  };

  const display = formatDisplay(value);

  const triggerClasses = cn(
    'flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-[9px] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-left text-[12.5px] text-[var(--fg)] outline-none transition-[border-color,background-color] duration-150 hover:border-[var(--line-strong)] focus-visible:border-[var(--accent)] data-[state=open]:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 md:h-[30px] md:rounded-[var(--radius-control)]',
    className,
  );

  const triggerContent = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <CalendarClock className="size-3.5 shrink-0 text-[var(--muted)]" />
        <span
          className={cn(
            'truncate font-mono tabular-nums',
            !display && 'font-sans text-[var(--muted)]',
          )}
        >
          {display || resolvedPlaceholder}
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

  const panelBody = (
    <div className="flex flex-col gap-3">
      <div className={cn('flex gap-3', isMobile ? 'flex-col' : 'flex-row items-start')}>
        <div className={cn(isMobile ? 'w-full' : 'w-[280px] shrink-0')}>
          <DatePickerPanel
            value={draftDate}
            todayKey={todayKey}
            presets={[]}
            hideFooter
            onSelect={setDraftDate}
            onClose={() => setOpen(false)}
          />
        </div>
        <div
          className={cn(
            isMobile
              ? 'border-t border-[var(--line-2)] pt-2.5'
              : 'w-[144px] shrink-0 border-l border-[var(--line-2)] pl-3',
          )}
        >
          <TimeColumns
            hour={draftHour}
            minute={draftMinute}
            onChange={(h, m) => {
              setDraftHour(h);
              setDraftMinute(m);
            }}
            heightClass={isMobile ? 'h-[120px]' : 'h-[236px]'}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-[var(--line-2)] pt-2.5">
        <div>
          {value && (
            <Button type="button" variant="ghost" size="xs" onClick={clearValue}>
              {t('common.clear')}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setDraftDate(isoDate(new Date()))}
          >
            {t('common.today')}
          </Button>
          <Button type="button" size="xs" onClick={confirmValue}>
            {t('common.done')}
          </Button>
        </div>
      </div>
    </div>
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
          onClick={openPicker}
          className={triggerClasses}
        >
          {triggerContent}
        </button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            mobileMode="center"
            showCloseButton={false}
            aria-describedby={undefined}
            className="max-h-[calc(var(--today-vvh,100dvh)-max(2rem,max(var(--desktop-top-offset),var(--mobile-safe-top))+env(safe-area-inset-bottom)+24px))] w-[min(340px,calc(100vw-24px))] max-w-none gap-0 overflow-y-auto rounded-[20px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-4 shadow-[var(--shadow-dialog)]"
          >
            <DialogTitle className="sr-only">{resolvedAriaLabel}</DialogTitle>
            {open && panelBody}
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) openPicker();
        else setOpen(false);
      }}
    >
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
        className="w-auto max-w-[calc(100vw-16px)] rounded-[16px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-3.5 shadow-[var(--shadow-popover)]"
      >
        {open && panelBody}
      </PopoverContent>
    </Popover>
  );
}
