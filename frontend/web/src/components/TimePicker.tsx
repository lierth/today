import { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { useIsMobile } from '@/lib/useIsMobile';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function parseTime(value: string): { hour: string; minute: string } {
  const m = value.match(/^(\d{1,2}):(\d{1,2})/);
  if (!m) return { hour: '09', minute: '00' };
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return {
    hour: String(h).padStart(2, '0'),
    minute: String(min).padStart(2, '0'),
  };
}

/**
 * Reusable dual-column scrollable hour (`00–23`) and minute (`00–59`) selector.
 * Automatically scrolls active options into view when mounted.
 */
export function TimeColumns({
  hour,
  minute,
  onChange,
  heightClass = 'h-[216px]',
  className,
}: {
  hour: string;
  minute: string;
  onChange: (nextHour: string, nextMinute: string) => void;
  heightClass?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const activeHourRef = useRef<HTMLButtonElement | null>(null);
  const activeMinuteRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeHourRef.current?.scrollIntoView?.({ block: 'center' });
    activeMinuteRef.current?.scrollIntoView?.({ block: 'center' });
  }, []);

  return (
    <div className={cn('grid grid-cols-2 gap-2 select-none', className)}>
      <div className="flex flex-col gap-1">
        <div className="text-center text-[11px] font-medium text-[var(--muted)]">
          {t('timePicker.hour')}
        </div>
        <div
          role="listbox"
          aria-label={t('timePicker.hourAria')}
          className={cn(
            'overflow-y-auto overscroll-none rounded-[10px] border border-[var(--line-2)] bg-[var(--surface-2)]/55 p-1',
            heightClass,
          )}
        >
          {HOURS.map((h) => {
            const active = h === hour;
            return (
              <button
                key={h}
                ref={active ? activeHourRef : undefined}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onChange(h, minute)}
                className={cn(
                  'mb-0.5 flex h-8 w-full items-center justify-center rounded-full font-mono text-[13px] tabular-nums transition-colors last:mb-0',
                  active
                    ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)]'
                    : 'text-[var(--fg-2)] hover:bg-[var(--pill-hover)] hover:text-[var(--fg)]',
                )}
              >
                {h}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div className="text-center text-[11px] font-medium text-[var(--muted)]">
          {t('timePicker.minute')}
        </div>
        <div
          role="listbox"
          aria-label={t('timePicker.minuteAria')}
          className={cn(
            'overflow-y-auto overscroll-none rounded-[10px] border border-[var(--line-2)] bg-[var(--surface-2)]/55 p-1',
            heightClass,
          )}
        >
          {MINUTES.map((m) => {
            const active = m === minute;
            return (
              <button
                key={m}
                ref={active ? activeMinuteRef : undefined}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onChange(hour, m)}
                className={cn(
                  'mb-0.5 flex h-8 w-full items-center justify-center rounded-full font-mono text-[13px] tabular-nums transition-colors last:mb-0',
                  active
                    ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)]'
                    : 'text-[var(--fg-2)] hover:bg-[var(--pill-hover)] hover:text-[var(--fg)]',
                )}
              >
                {m}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export interface TimePickerProps {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
}

/**
 * Dual-theme responsive two-column time picker (`00–23` hour / `00–59` minute).
 * Uses a floating Popover on desktop (`>=768px`) and a centered Dialog card on mobile (`<768px`).
 */
export function TimePicker({
  value,
  onChange,
  required = false,
  ariaLabel,
  placeholder,
  className,
}: TimePickerProps) {
  const { t } = useI18n();
  const resolvedAriaLabel = ariaLabel ?? t('common.selectTime');
  const resolvedPlaceholder = placeholder ?? t('common.allDay');
  const isMobile = useIsMobile();
  const [draft, setDraft] = useState<string | null>(null);
  const open = draft !== null;
  const { hour, minute } = parseTime(draft ?? value ?? '09:00');

  const accept = (time: string) => {
    onChange(time);
    setDraft(null);
  };

  const panelContent = (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between border-b border-[var(--line-2)] pb-2">
        <span className="text-[12.5px] font-medium text-[var(--muted)]">{resolvedAriaLabel}</span>
        <span className="font-mono text-[14px] font-semibold tabular-nums text-[var(--fg)]">
          {hour}:{minute}
        </span>
      </div>
      <TimeColumns
        hour={hour}
        minute={minute}
        onChange={(h, m) => setDraft(`${h}:${m}`)}
      />
      <div className="flex items-center justify-end gap-2 border-t border-[var(--line-2)] pt-2.5">
        {!required && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mr-auto"
            onClick={() => accept('')}
          >
            {t('timePicker.setAllDay')}
          </Button>
        )}
        <Button type="button" size="sm" onClick={() => accept(`${hour}:${minute}`)}>
          {t('common.done')}
        </Button>
      </div>
    </div>
  );

  const triggerClasses = cn(
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-[9px] border border-[var(--line)] bg-[var(--surface)] px-2.5 font-mono text-[13px] font-medium tabular-nums text-[var(--fg)] outline-none transition-[border-color,background-color] duration-150 hover:border-[var(--line-strong)] focus-visible:border-[var(--accent)] data-[state=open]:border-[var(--accent)] md:h-[30px] md:rounded-[var(--radius-control)] md:text-[12.5px]',
    !value && 'font-sans text-[var(--muted)]',
    className,
  );

  if (isMobile) {
    return (
      <>
        <button
          type="button"
          aria-label={resolvedAriaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-state={open ? 'open' : 'closed'}
          onClick={() => setDraft(value || '09:00')}
          className={triggerClasses}
        >
          <Clock className="size-3.5 shrink-0 text-[var(--muted)]" />
          <span>{value || resolvedPlaceholder}</span>
        </button>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!next) setDraft(null);
          }}
        >
          <DialogContent
            mobileMode="center"
            showCloseButton={false}
            aria-describedby={undefined}
            className="w-[min(280px,calc(100vw-24px))] max-w-none gap-0 rounded-[20px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-4 shadow-[var(--shadow-dialog)]"
          >
            <DialogTitle className="sr-only">{resolvedAriaLabel}</DialogTitle>
            {open && panelContent}
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => setDraft(next ? value || '09:00' : null)}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={resolvedAriaLabel}
          aria-haspopup="dialog"
          className={triggerClasses}
        >
          <Clock className="size-3.5 shrink-0 text-[var(--muted)]" />
          <span>{value || resolvedPlaceholder}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[232px] rounded-[16px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-3.5 shadow-[var(--shadow-popover)]"
      >
        {open && panelContent}
      </PopoverContent>
    </Popover>
  );
}
