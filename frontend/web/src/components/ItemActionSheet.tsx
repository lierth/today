import { useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import {
  Ban,
  CalendarDays,
  CalendarOff,
  ChevronRight,
  Flag,
  FolderKanban,
  Pin,
  PinOff,
  RotateCcw,
  Sun,
  Sunrise,
  Trash2,
} from 'lucide-react';
import type { Item } from '@today/shared';
import { useCategories, usePatchItem, useSetItemStatus } from '@/lib/queries';
import { effectivePriority, flagsForPriority, PRIORITY_OPTIONS_DESC } from '@/lib/priority';
import { getQuickDatePresets } from '@/lib/schedule';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet';

export interface ItemActionSheetProps {
  item: Item | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (item: Item) => void;
  onBeforeMutate?: () => void;
  openedByLongPress?: boolean;
}

const LONG_PRESS_GUARD_MS = 420;

/**
 * Mobile (`<768px`) bottom action sheet triggered by row tail `…` or 450ms stationary long-press.
 * Mirrors desktop `ItemContextMenu` with touch-friendly date & priority grids.
 */
export function ItemActionSheet({
  item,
  open,
  onOpenChange,
  onDelete,
  onBeforeMutate,
  openedByLongPress = false,
}: ItemActionSheetProps) {
  const patch = usePatchItem(item?.id ?? '');
  const setStatus = useSetItemStatus();
  const categories = useCategories();
  const [catsOpen, setCatsOpen] = useState(false);
  const { t } = useI18n();
  const openedAtRef = useRef(0);
  const prevVisibleRef = useRef(false);
  const visible = open && Boolean(item);

  useLayoutEffect(() => {
    if (visible && !prevVisibleRef.current) {
      openedAtRef.current = performance.now();
    }
    prevVisibleRef.current = visible;
  }, [visible]);

  const inLongPressGuard = () =>
    Boolean(openedByLongPress && performance.now() - openedAtRef.current < LONG_PRESS_GUARD_MS);

  const catList = categories.data ?? [];
  const quickDates = getQuickDatePresets();
  const curPri = item ? effectivePriority(item) : 0;

  const close = () => {
    setCatsOpen(false);
    onOpenChange(false);
  };

  const runPatch = (body: Parameters<typeof patch.mutate>[0]['patch']) => {
    if (!item || inLongPressGuard()) return;
    onBeforeMutate?.();
    patch.mutate({ id: item.id, patch: body });
    close();
  };

  return (
    <Sheet
      open={visible}
      onOpenChange={(next) => {
        if (!next && inLongPressGuard()) return;
        if (!next) setCatsOpen(false);
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={false}
        onPointerDownOutside={(e) => {
          if (inLongPressGuard()) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (inLongPressGuard()) e.preventDefault();
        }}
        className="flex max-h-[82dvh] flex-col gap-0 overflow-hidden bg-[var(--bg)] p-0"
      >
        <SheetHeader className="shrink-0 border-b border-[var(--line-2)] px-4 pt-1 pb-3">
          <SheetTitle className="line-clamp-2 text-left text-[15px] font-semibold text-[var(--fg)]">
            {item?.title || t('item.actionsFallbackTitle')}
          </SheetTitle>
          <SheetDescription className="sr-only">{t('item.actionsDesc')}</SheetDescription>
        </SheetHeader>

        {item && (
          <div className="space-y-3.5 overflow-y-auto px-4 pt-3.5 pb-[calc(16px+var(--safe-bottom))]">
            {/* Quick Date */}
            <div className="space-y-1.5">
              <div className="px-0.5 text-[11.5px] font-medium text-[var(--muted)]">
                {t('item.quickDateSection')}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {quickDates.map((preset) => {
                  const Icon =
                    preset.id === 'today'
                      ? Sun
                      : preset.id === 'tomorrow'
                        ? Sunrise
                        : preset.id === 'nextWeek'
                          ? CalendarDays
                          : CalendarOff;
                  const active =
                    preset.id === 'none'
                      ? Boolean(item.inbox || !item.date_local)
                      : !item.inbox && item.date_local === preset.date;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        runPatch(
                          preset.id === 'none'
                            ? { date: '', inbox: true }
                            : { date: preset.date, inbox: false },
                        )
                      }
                      className={cn(
                        'flex flex-col items-center justify-center gap-1 rounded-[12px] border py-2.5 text-[12px] font-medium transition-colors active:scale-[0.97]',
                        active
                          ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                      )}
                    >
                      <Icon className="size-4" />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Priority */}
            <div className="space-y-1.5">
              <div className="px-0.5 text-[11.5px] font-medium text-[var(--muted)]">
                {t('priority.label')}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {PRIORITY_OPTIONS_DESC.map((p) => {
                  const active = curPri === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => runPatch(flagsForPriority(p.value))}
                      className={cn(
                        'flex flex-col items-center justify-center gap-1 rounded-[12px] border py-2.5 text-[12px] font-medium transition-colors active:scale-[0.97]',
                        active
                          ? 'border-[var(--line-strong)] font-semibold'
                          : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                      )}
                      style={
                        active ? { backgroundColor: p.softVar, color: p.colorVar } : undefined
                      }
                    >
                      <Flag className="size-4" style={{ color: p.colorVar }} />
                      <span>{p.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Actions list */}
            <div className="divide-y divide-[var(--line-2)] overflow-hidden rounded-[12px] border border-[var(--line)] bg-[var(--surface)]">
              <button
                type="button"
                onClick={() => runPatch({ pinned: !item.pinned })}
                className="flex min-h-11 w-full items-center gap-2.5 px-3.5 text-left text-[14px] text-[var(--fg)] active:bg-[var(--surface-2)]"
              >
                {item.pinned ? (
                  <PinOff className="size-4 text-[var(--muted)]" />
                ) : (
                  <Pin className="size-4 text-[var(--muted)]" />
                )}
                <span>{item.pinned ? t('common.unpin') : t('common.pin')}</span>
              </button>

              {catList.length > 0 && (
                <div>
                  <button
                    type="button"
                    aria-expanded={catsOpen}
                    onClick={() => {
                      if (inLongPressGuard()) return;
                      setCatsOpen((v) => !v);
                    }}
                    className="flex min-h-11 w-full items-center justify-between gap-2.5 px-3.5 text-left text-[14px] text-[var(--fg)] active:bg-[var(--surface-2)]"
                  >
                    <span className="flex items-center gap-2.5">
                      <FolderKanban className="size-4 text-[var(--muted)]" />
                      <span>{t('item.moveToList')}</span>
                    </span>
                    <ChevronRight
                      className={cn(
                        'size-4 text-[var(--muted)] transition-transform duration-150',
                        catsOpen && 'rotate-90',
                      )}
                    />
                  </button>
                  {catsOpen && (
                    <div className="max-h-44 space-y-0.5 overflow-y-auto border-t border-[var(--line-2)] bg-[var(--surface-2)] p-1.5">
                      <button
                        type="button"
                        onClick={() => runPatch({ category_id: '' })}
                        className={cn(
                          'flex min-h-9 w-full items-center rounded-[8px] px-3 text-left text-[13.5px]',
                          !item.category_id
                            ? 'font-semibold text-[var(--accent)]'
                            : 'text-[var(--fg-2)]',
                        )}
                      >
                        {t('common.uncategorized')}
                      </button>
                      {catList.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => runPatch({ category_id: c.id })}
                          className={cn(
                            'flex min-h-9 w-full items-center truncate rounded-[8px] px-3 text-left text-[13.5px]',
                            item.category_id === c.id
                              ? 'font-semibold text-[var(--accent)]'
                              : 'text-[var(--fg-2)]',
                          )}
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  if (inLongPressGuard()) return;
                  onBeforeMutate?.();
                  setStatus.mutate({
                    item,
                    status: item.status === 'cancelled' ? 'open' : 'cancelled',
                  });
                  close();
                }}
                className="flex min-h-11 w-full items-center gap-2.5 px-3.5 text-left text-[14px] text-[var(--fg)] active:bg-[var(--surface-2)]"
              >
                {item.status === 'cancelled' ? (
                  <RotateCcw className="size-4 text-[var(--muted)]" />
                ) : (
                  <Ban className="size-4 text-[var(--muted)]" />
                )}
                <span>
                  {item.status === 'cancelled'
                    ? t(
                        item.rrule || item.series_id
                          ? 'item.restoreOccurrence'
                          : 'common.restoreOpen',
                      )
                    : t(item.rrule || item.series_id ? 'item.skipOccurrence' : 'common.abandon')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (inLongPressGuard()) return;
                  const target = item;
                  close();
                  onDelete(target);
                }}
                className="flex min-h-11 w-full items-center gap-2.5 px-3.5 text-left text-[14px] text-[var(--error)] active:bg-[var(--error-soft)]"
              >
                <Trash2 className="size-4" />
                <span>{t('common.delete')}</span>
              </button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
