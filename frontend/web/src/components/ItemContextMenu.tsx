import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@/lib/i18n';
import {
  Ban,
  CalendarDays,
  CalendarOff,
  ChevronRight,
  Flag,
  FolderKanban,
  PanelRightOpen,
  Pin,
  PinOff,
  RotateCcw,
  Sun,
  Sunrise,
  Timer,
  Trash2,
  Watch,
} from 'lucide-react';
import type { Item } from '@today/shared';
import { useCategories, usePatchItem, useSetItemStatus, useStartFocus } from '@/lib/queries';
import { haptic } from '@/lib/haptics';
import { effectivePriority, flagsForPriority, PRIORITY_OPTIONS_DESC } from '@/lib/priority';
import { getQuickDatePresets } from '@/lib/schedule';
import { cn } from '@/lib/utils';

export interface ItemContextMenuState {
  item: Item;
  x: number;
  y: number;
}

/**
 * Lightweight zero-dependency desktop context menu portaled to `document.body`.
 * Supports 1-click date/priority updates with 0ms optimistic patching.
 */
export function ItemContextMenu({
  state,
  onClose,
  onOpen,
  onDelete,
  onBeforeMutate,
}: {
  state: ItemContextMenuState | null;
  onClose: () => void;
  onOpen: () => void;
  onDelete: () => void;
  onBeforeMutate?: () => void;
}) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [catsOpen, setCatsOpen] = useState(false);

  const item = state?.item;
  const patch = usePatchItem(item?.id ?? '');
  const setStatus = useSetItemStatus();
  const startFocus = useStartFocus();
  const categories = useCategories();
  const catList = categories.data ?? [];

  useLayoutEffect(() => {
    if (!state) return;
    setCatsOpen(false);
    const el = menuRef.current;
    const width = el?.offsetWidth || 236;
    const height = el?.offsetHeight || 310;
    const pad = 8;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const left = Math.max(pad, Math.min(state.x, vw - width - pad));
    const top = Math.max(pad, Math.min(state.y, vh - height - pad));
    setPos({ left, top });
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest?.('[data-haptic="1"]')) return;
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [state, onClose]);

  if (!state || !item) return null;

  const quickDates = getQuickDatePresets();
  const currentPri = effectivePriority(item);

  const runPatch = (body: Parameters<typeof patch.mutate>[0]['patch']) => {
    onBeforeMutate?.();
    patch.mutate({ id: item.id, patch: body });
    onClose();
  };

  const node = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('item.menuAria')}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[var(--z-context)] w-[236px] rounded-[12px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-1.5 shadow-[var(--shadow-popover)]"
    >
      {/* Row 1: Date quick-set */}
      <div className="px-1.5 pt-1 pb-0.5 text-[10.5px] font-semibold text-[var(--muted)]">
        {t('item.dateSection')}
      </div>
      <div className="grid grid-cols-4 gap-1 px-1 pb-1.5">
        {quickDates.map((preset) => {
          const Icon =
            preset.id === 'today'
              ? Sun
              : preset.id === 'tomorrow'
                ? Sunrise
                : preset.id === 'nextWeek'
                  ? CalendarDays
                  : CalendarOff;
          const isNone = preset.id === 'none';
          const active = isNone
            ? Boolean(item.inbox || !item.date_local)
            : !item.inbox && item.date_local === preset.date;
          return (
            <button
              key={preset.id}
              type="button"
              title={isNone ? t('quickAdd.clearDate') : preset.label}
              aria-label={
                isNone ? t('quickAdd.clearDate') : t('item.setDateAria', { label: preset.label })
              }
              onClick={() =>
                runPatch(
                  isNone ? { date: '', inbox: true } : { date: preset.date, inbox: false },
                )
              }
              className={cn(
                'flex flex-col items-center gap-0.5 rounded-[7px] py-1.5 text-[10px] font-medium transition-colors hover:bg-[var(--surface-2)]',
                active
                  ? isNone
                    ? 'bg-[var(--surface-2)] text-[var(--fg)]'
                    : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--fg-2)]',
              )}
            >
              <Icon className="size-4" />
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Row 2: Priority quick-set */}
      <div className="border-t border-[var(--line-2)] px-1.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold text-[var(--muted)]">
        {t('priority.label')}
      </div>
      <div className="grid grid-cols-4 gap-1 px-1 pb-1.5">
        {PRIORITY_OPTIONS_DESC.map((p) => {
          const active = currentPri === p.value;
          return (
            <button
              key={p.value}
              type="button"
              title={t('priority.title', { label: p.label })}
              aria-label={t('priority.aria', { label: p.label })}
              aria-pressed={active}
              onClick={() => runPatch(flagsForPriority(p.value))}
              className={cn(
                'flex flex-col items-center gap-0.5 rounded-[7px] border py-1.5 text-[10px] font-medium transition-colors',
                active
                  ? 'font-semibold'
                  : 'border-transparent text-[var(--fg-2)] hover:bg-[var(--surface-2)]',
              )}
              style={
                active
                  ? {
                      backgroundColor: p.softVar,
                      borderColor: p.colorVar,
                      color: p.colorVar,
                    }
                  : undefined
              }
            >
              <Flag className="size-3.5" style={{ color: p.colorVar }} />
              {p.label}
            </button>
          );
        })}
      </div>

      {/* Action list */}
      <div className="space-y-0.5 border-t border-[var(--line-2)] pt-1">
        <button
          type="button"
          role="menuitem"
          onClick={() => runPatch({ pinned: !item.pinned })}
          className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)]"
        >
          {item.pinned ? (
            <PinOff className="size-3.5 text-[var(--muted)]" />
          ) : (
            <Pin className="size-3.5 text-[var(--muted)]" />
          )}
          {item.pinned ? t('common.unpin') : t('common.pin')}
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onOpen();
          }}
          className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)]"
        >
          <PanelRightOpen className="size-3.5 text-[var(--muted)]" />
          {t('item.openDetails')}
        </button>

        {catList.length > 0 && (
          <div>
            <button
              type="button"
              role="menuitem"
              aria-expanded={catsOpen}
              onClick={() => setCatsOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)]"
            >
              <span className="flex items-center gap-2">
                <FolderKanban className="size-3.5 text-[var(--muted)]" />
                {t('item.moveToList')}
              </span>
              <ChevronRight
                className={cn(
                  'size-3.5 text-[var(--muted)] transition-transform duration-150',
                  catsOpen && 'rotate-90',
                )}
              />
            </button>
            {catsOpen && (
              <div className="mt-0.5 max-h-36 space-y-0.5 overflow-y-auto rounded-[7px] bg-[var(--surface-2)] p-1">
                <button
                  type="button"
                  onClick={() => runPatch({ category_id: '' })}
                  className={cn(
                    'flex w-full items-center rounded-[5px] px-2 py-1 text-left text-[12px] transition-colors hover:bg-[var(--pill)]',
                    !item.category_id ? 'font-semibold text-[var(--accent)]' : 'text-[var(--fg-2)]',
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
                      'flex w-full items-center truncate rounded-[5px] px-2 py-1 text-left text-[12px] transition-colors hover:bg-[var(--pill)]',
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

        <div className="my-1 border-t border-[var(--line-2)]" />
        {item.status === 'open' && (
          <>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                haptic('light');
                onClose();
                startFocus.mutate({
                  item_id: item.id,
                  title: item.title,
                  mode: 'countdown',
                  duration_sec: 1500,
                });
              }}
              className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)]"
            >
              <Timer className="size-3.5 text-[var(--accent)]" />
              {t('focus.start25')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                haptic('light');
                onClose();
                startFocus.mutate({
                  item_id: item.id,
                  title: item.title,
                  mode: 'stopwatch',
                });
              }}
              className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)]"
            >
              <Watch className="size-3.5 text-[var(--muted)]" />
              {t('focus.startStopwatch')}
            </button>
            <div className="my-1 border-t border-[var(--line-2)]" />
          </>
        )}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            setStatus.mutate({
              item,
              status: item.status === 'cancelled' ? 'open' : 'cancelled',
            });
          }}
          className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--fg)] transition-colors hover:bg-[var(--surface-2)]"
        >
          {item.status === 'cancelled' ? (
            <RotateCcw className="size-3.5 text-[var(--muted)]" />
          ) : (
            <Ban className="size-3.5 text-[var(--muted)]" />
          )}
          {item.status === 'cancelled'
            ? t(
                item.rrule || item.series_id
                  ? 'item.restoreOccurrence'
                  : 'common.restoreOpen',
              )
            : t(item.rrule || item.series_id ? 'item.skipOccurrence' : 'common.abandon')}
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onDelete();
          }}
          className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-[var(--error)] transition-colors hover:bg-[var(--error-soft)]"
        >
          <Trash2 className="size-3.5" />
          {t('common.delete')}
        </button>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}
