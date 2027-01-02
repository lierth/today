import { useMemo, useState } from 'react';
import { Info, X } from 'lucide-react';
import type { SubCurrency, SubFXSource } from '@today/shared';
import { SUB_CURRENCIES } from '@/lib/subscriptions';
import { useI18n } from '@/lib/i18n';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { haptic } from '@/lib/haptics';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';

export interface SubscriptionRatesButtonProps {
  currencies: SubCurrency[];
  rates?: Partial<Record<SubCurrency, number>>;
  updatedAt?: string;
  source?: SubFXSource;
}

function formatLocalDate(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function SubscriptionRatesButton({
  currencies,
  rates,
  updatedAt,
  source,
}: SubscriptionRatesButtonProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  const closeSheet = () => setOpen(false);

  const rows = useMemo(() => {
    const activeSet = new Set(currencies);
    return SUB_CURRENCIES.filter((cur) => cur !== 'CNY' && activeSet.has(cur))
      .map((cur) => {
        const rate = rates?.[cur];
        if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
          return null;
        }
        const isJpy = cur === 'JPY';
        return {
          cur,
          unit: isJpy ? '100 JPY' : `1 ${cur}`,
          cny: `¥${(isJpy ? rate * 100 : rate).toFixed(2)}`,
        };
      })
      .filter((item): item is { cur: SubCurrency; unit: string; cny: string } => item !== null);
  }, [currencies, rates]);

  const { dismiss } = useModalHistory(
    open && isMobile && rows.length > 0,
    closeSheet,
    'subscription-rates',
  );

  if (rows.length === 0) return null;

  const isFallback = source === 'fallback' || !updatedAt;
  const dateLabel = isFallback ? '' : formatLocalDate(updatedAt);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      if (isMobile) haptic('light');
      setOpen(true);
    } else {
      dismiss();
    }
  };

  const triggerClass =
    "relative -my-1 -mr-1 grid size-6 shrink-0 place-items-center rounded-[6px] text-[var(--faint)] transition-[background-color,color] duration-[var(--dur-fast)] ease-[var(--ease-out)] after:absolute after:-inset-2 after:content-[''] hover:bg-[var(--surface-2)] hover:text-[var(--fg-2)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] data-[state=open]:bg-[var(--accent-soft)] data-[state=open]:text-[var(--accent)] md:size-5 md:after:hidden";

  const triggerButton = (
    <button
      type="button"
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
      aria-label={t('subs.ratesAria')}
      aria-haspopup={isMobile ? 'dialog' : undefined}
      aria-expanded={isMobile ? open : undefined}
      data-state={isMobile ? (open ? 'open' : 'closed') : undefined}
      className={triggerClass}
    >
      <Info className="size-3" aria-hidden="true" />
    </button>
  );

  const metaRow = (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className={cn(isFallback ? 'text-[var(--warning)]' : 'text-[var(--muted)]')}>
        {isFallback ? t('subs.ratesFallback') : t('subs.ratesLive')}
      </span>
      {dateLabel && <span className="font-mono tabular-nums text-[var(--muted)]">{dateLabel}</span>}
    </div>
  );

  if (isMobile) {
    return (
      <>
        {triggerButton}
        <Sheet open={open} onOpenChange={handleOpenChange}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="gap-3 bg-background px-4 pt-1 pb-[calc(var(--safe-bottom)+16px)]"
          >
            <div className="flex h-9 items-center justify-between gap-2">
              <SheetTitle className="text-[15px] font-semibold leading-none text-[var(--fg)]">
                {t('subs.ratesTitle')}
              </SheetTitle>
              <SheetDescription className="sr-only">{t('subs.ratesAria')}</SheetDescription>
              <SheetClose
                aria-label={t('common.close')}
                className="grid size-8 place-items-center rounded-[8px] text-[var(--muted)] transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] active:bg-[var(--surface-2)] active:text-[var(--fg)]"
              >
                <X className="size-4" />
              </SheetClose>
            </div>
            <div className="divide-y divide-[var(--line-2)] rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3">
              {rows.map((row) => (
                <div
                  key={row.cur}
                  className="flex h-10 items-center justify-between gap-3 text-[13px]"
                >
                  <span className="font-mono tabular-nums text-[var(--fg-2)]">{row.unit}</span>
                  <span className="font-mono font-semibold tabular-nums text-[var(--fg)]">
                    {row.cny}
                  </span>
                </div>
              ))}
            </div>
            <div className="px-0.5">{metaRow}</div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <PopoverContent align="start" side="bottom" sideOffset={6} className="w-[216px] p-2.5">
        <div className="divide-y divide-[var(--line-2)]">
          {rows.map((row) => (
            <div key={row.cur} className="flex h-7 items-center justify-between gap-2 text-[12px]">
              <span className="font-mono tabular-nums text-[var(--fg-2)]">{row.unit}</span>
              <span className="font-mono font-semibold tabular-nums text-[var(--fg)]">
                {row.cny}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-2 border-t border-[var(--line-2)] pt-2">{metaRow}</div>
      </PopoverContent>
    </Popover>
  );
}
