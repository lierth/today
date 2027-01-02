import { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { haptic } from '@/lib/haptics';
import {
  getSubscriptionIconLabel,
  SUBSCRIPTION_ICONS,
  type SubscriptionIconDef,
} from '@/lib/subscriptionIcons';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';

type IconGroupFilter = 'all' | 'brand' | 'generic';

export interface SubscriptionIconPickerProps {
  /** Raw icon key (`''` for auto-matching, known key, or unknown legacy key). */
  value: string;
  /** Currently effective icon resolved from `{ icon, name, manage_url, category }`. */
  previewIcon: SubscriptionIconDef;
  onChange: (next: string) => void;
  disabled?: boolean;
}

const BRAND_ICONS = SUBSCRIPTION_ICONS.filter((item) => item.group === 'brand');
const GENERIC_ICONS = SUBSCRIPTION_ICONS.filter((item) => item.group === 'generic');

function matchesQuery(def: SubscriptionIconDef, q: string): boolean {
  if (!q) return true;
  if (def.key.toLowerCase().includes(q)) return true;
  if (def.labelZh.toLowerCase().includes(q)) return true;
  if (def.labelEn.toLowerCase().includes(q)) return true;
  return def.keywords.some((kw) => kw.toLowerCase().includes(q));
}

export function SubscriptionIconPicker({
  value,
  previewIcon,
  onChange,
  disabled = false,
}: SubscriptionIconPickerProps) {
  const { t, locale } = useI18n();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<IconGroupFilter>('all');

  const closePicker = () => {
    setOpen(false);
    setQuery('');
    setGroup('all');
  };

  const { dismiss: dismissPicker } = useModalHistory(
    open && isMobile,
    closePicker,
    'subscription-icon-picker',
  );

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setOpen(true);
    } else {
      dismissPicker();
    }
  };

  const handleSelect = (key: string) => {
    if (isMobile) haptic('light');
    onChange(key);
    dismissPicker();
  };

  const normalizedQuery = query.trim().toLowerCase();

  const filteredAll = useMemo(() => {
    if (normalizedQuery) {
      return SUBSCRIPTION_ICONS.filter((item) => matchesQuery(item, normalizedQuery));
    }
    if (group === 'brand') return BRAND_ICONS;
    if (group === 'generic') return GENERIC_ICONS;
    return SUBSCRIPTION_ICONS;
  }, [group, normalizedQuery]);

  const filteredBrands = useMemo(
    () => BRAND_ICONS.filter((item) => matchesQuery(item, normalizedQuery)),
    [normalizedQuery],
  );
  const filteredGeneric = useMemo(
    () => GENERIC_ICONS.filter((item) => matchesQuery(item, normalizedQuery)),
    [normalizedQuery],
  );

  const PreviewComponent = previewIcon.Component;
  const previewLabel = getSubscriptionIconLabel(previewIcon, locale);
  const isAuto = value === '';

  const triggerButton = (
    <button
      type="button"
      disabled={disabled}
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
      aria-label={t('subs.iconPickerAria')}
      aria-haspopup={isMobile ? 'dialog' : undefined}
      aria-expanded={isMobile ? open : undefined}
      title={previewLabel}
      className="grid size-9 shrink-0 place-items-center rounded-[9px] border border-input bg-card text-[var(--fg)] transition-[border-color,background-color,color] duration-[var(--dur-color)] ease-[var(--ease-out)] hover:bg-[var(--surface-2)] focus-visible:border-[var(--accent)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 md:size-[30px] md:rounded-[var(--radius-control)]"
    >
      <PreviewComponent className="size-4" />
    </button>
  );

  if (isMobile) {
    const hasResults = filteredBrands.length > 0 || filteredGeneric.length > 0;
    return (
      <>
        {triggerButton}
        <Sheet open={open} onOpenChange={handleOpenChange}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="flex max-h-[72dvh] flex-col gap-0 overflow-hidden bg-background px-0 pb-0"
          >
            <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-4">
              <SheetTitle className="text-[15px] font-semibold leading-none text-[var(--fg)]">
                {t('subs.iconPickerTitle')}
              </SheetTitle>
              <SheetDescription className="sr-only">{t('subs.iconPickerAria')}</SheetDescription>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelect('')}
                  className={cn(
                    'inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[13.5px] font-medium transition-colors duration-[var(--dur-color)] ease-[var(--ease-out)]',
                    isAuto
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--fg-2)] active:bg-[var(--surface-2)]',
                  )}
                >
                  {isAuto && <Check className="size-3.5" strokeWidth={2.2} />}
                  {t('subs.iconAuto')}
                </button>
                <SheetClose
                  aria-label={t('common.close')}
                  className="grid size-8 place-items-center rounded-[8px] text-[var(--muted)] transition-colors duration-[var(--dur-color)] ease-[var(--ease-out)] active:bg-[var(--surface-2)] active:text-[var(--fg)]"
                >
                  <X className="size-4" />
                </SheetClose>
              </div>
            </div>

            <div className="shrink-0 px-4 pb-3">
              <div className="relative flex items-center">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 size-4 text-[var(--muted)]"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('subs.iconSearchPlaceholder')}
                  aria-label={t('subs.iconSearchPlaceholder')}
                  className="h-9 w-full rounded-[10px] border border-transparent bg-[var(--surface-2)] pl-9 pr-8 text-[13.5px] text-[var(--fg)] outline-none transition-colors duration-[var(--dur-color)] ease-[var(--ease-out)] placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
                />
                {query && (
                  <button
                    type="button"
                    aria-label={t('subs.iconClearSearch')}
                    onClick={() => setQuery('')}
                    className="absolute right-2 grid size-6 place-items-center rounded-full text-[var(--muted)] active:bg-[var(--pill-hover)] active:text-[var(--fg)]"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(16px+var(--safe-bottom))]">
              {!hasResults ? (
                <p className="py-10 text-center text-[13px] text-[var(--muted)]">
                  {t('subs.iconNoMatch')}
                </p>
              ) : (
                <div className="space-y-4">
                  {filteredBrands.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="px-0.5 text-[11.5px] font-medium text-[var(--muted)]">
                        {t('subs.iconSectionBrand')}
                      </h3>
                      <div className="grid grid-cols-4 gap-2">
                        {filteredBrands.map((def) => {
                          const Icon = def.Component;
                          const label = getSubscriptionIconLabel(def, locale);
                          const selected = value === def.key;
                          return (
                            <button
                              key={def.key}
                              type="button"
                              aria-label={label}
                              aria-pressed={selected}
                              onClick={() => handleSelect(def.key)}
                              className={cn(
                                'flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-1 rounded-[10px] border px-1 py-2 text-center transition-[border-color,background-color,color] duration-[var(--dur-color)] ease-[var(--ease-out)]',
                                selected
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'border-[var(--line-2)] bg-[var(--surface-2)]/60 text-[var(--fg)] active:bg-[var(--surface-2)]',
                              )}
                            >
                              <Icon className="size-5" />
                              <span className="w-full truncate text-[10.5px] leading-tight text-[var(--fg-2)]">
                                {label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {filteredGeneric.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="px-0.5 text-[11.5px] font-medium text-[var(--muted)]">
                        {t('subs.iconSectionGeneric')}
                      </h3>
                      <div className="grid grid-cols-4 gap-2">
                        {filteredGeneric.map((def) => {
                          const Icon = def.Component;
                          const label = getSubscriptionIconLabel(def, locale);
                          const selected = value === def.key;
                          return (
                            <button
                              key={def.key}
                              type="button"
                              aria-label={label}
                              aria-pressed={selected}
                              onClick={() => handleSelect(def.key)}
                              className={cn(
                                'flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-1 rounded-[10px] border px-1 py-2 text-center transition-[border-color,background-color,color] duration-[var(--dur-color)] ease-[var(--ease-out)]',
                                selected
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'border-[var(--line-2)] bg-[var(--surface-2)]/60 text-[var(--fg)] active:bg-[var(--surface-2)]',
                              )}
                            >
                              <Icon className="size-5" />
                              <span className="w-full truncate text-[10.5px] leading-tight text-[var(--fg-2)]">
                                {label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <Popover modal open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="flex max-h-[min(320px,var(--radix-popover-content-available-height))] w-[288px] flex-col gap-2 overflow-hidden p-2.5"
      >
        <div className="relative flex shrink-0 items-center">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2 size-3.5 text-[var(--muted)]"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('subs.iconSearchPlaceholder')}
            aria-label={t('subs.iconSearchPlaceholder')}
            className="h-[28px] w-full rounded-[var(--radius-control)] border border-input bg-card pl-7 pr-6 text-[12px] text-[var(--fg)] outline-none transition-[border-color,background-color] duration-[var(--dur-color)] ease-[var(--ease-out)] placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
          />
          {query && (
            <button
              type="button"
              aria-label={t('subs.iconClearSearch')}
              onClick={() => setQuery('')}
              className="absolute right-1.5 grid size-5 place-items-center rounded text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
            >
              <X className="size-3" />
            </button>
          )}
        </div>

        {!normalizedQuery && (
          <div className="flex shrink-0 items-center gap-1" role="group">
            {(
              [
                ['all', t('subs.iconTabAll')],
                ['brand', t('subs.iconTabBrand')],
                ['generic', t('subs.iconTabGeneric')],
              ] as const
            ).map(([key, label]) => {
              const active = group === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setGroup(key)}
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11.5px] font-medium transition-colors duration-[var(--dur-color)] ease-[var(--ease-out)]',
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          {filteredAll.length === 0 ? (
            <p className="py-6 text-center text-[12px] text-[var(--muted)]">
              {t('subs.iconNoMatch')}
            </p>
          ) : (
            <div className="grid grid-cols-6 gap-1">
              {filteredAll.map((def) => {
                const Icon = def.Component;
                const label = getSubscriptionIconLabel(def, locale);
                const selected = value === def.key;
                return (
                  <button
                    key={def.key}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={selected}
                    onClick={() => handleSelect(def.key)}
                    className={cn(
                      'grid size-10 place-items-center rounded-[var(--radius-control)] border transition-[border-color,background-color,color] duration-[var(--dur-color)] ease-[var(--ease-out)] focus-visible:border-[var(--accent)] focus-visible:outline-none',
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-transparent text-[var(--fg)] hover:bg-[var(--surface-2)]',
                    )}
                  >
                    <Icon className="size-[18px]" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--line-2)] pt-2">
          <button
            type="button"
            onClick={() => handleSelect('')}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-[var(--radius-control)] px-1.5 text-[11.5px] font-medium transition-colors duration-[var(--dur-color)] ease-[var(--ease-out)]',
              isAuto
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--fg-2)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]',
            )}
          >
            {isAuto && <Check className="size-3" strokeWidth={2.2} />}
            {t('subs.iconAuto')}
          </button>
          <span className="min-w-0 truncate text-[11.5px] text-[var(--muted)]">{previewLabel}</span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
