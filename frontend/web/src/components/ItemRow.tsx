import { memo, useEffect, useRef, useState } from 'react';
import { itemClock } from '@/lib/schedule';
import {
  effectivePriority,
  formatReminderShort,
  itemQuadrant,
  QUADRANT_META,
  subtaskProgress,
} from '@/lib/priority';
import { useCategories } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import {
  Ban,
  Bell,
  Check,
  Ellipsis,
  ListChecks,
  Pin,
  PinOff,
  Repeat,
  RotateCcw,
  Sunrise,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { useActiveItemId } from '@/lib/itemDialog';
import { useIsMobile } from '@/lib/useIsMobile';
import { haptic } from '@/lib/haptics';
import { ItemActionSheet } from './ItemActionSheet';
import { ItemContextMenu, type ItemContextMenuState } from './ItemContextMenu';
import { Tick } from './Tick';
import type { Item } from '@today/shared';

export interface ItemRowProps {
  item: Item;
  onToggle: (done: boolean) => void;
  onOpen: () => void;
  onPin: () => void;
  onToggleCancelled?: () => void;
  onMoveTomorrow?: () => void;
  onDelete: () => void;
  busy?: boolean;
  dragHandle?: React.ReactNode;
  trailing?: string;
  query?: string;
  compact?: boolean;
  kbdSelected?: boolean;
}

const SWIPE_OPEN_EVENT = 'today:swipe-open';
const RIGHT_TRIGGER = 64;

/**
 * Ticket Row: ruled archival row with 3px left priority stamp bar, chamfered
 * square tick box, title, compact metadata pills, and native mobile swipe
 * actions (left: tomorrow/delete, right: complete/reopen).
 */
function ItemRowImpl({
  item,
  onToggle,
  onOpen,
  onPin,
  onToggleCancelled,
  onMoveTomorrow,
  onDelete,
  busy,
  dragHandle,
  trailing,
  query,
  compact = false,
  kbdSelected = false,
}: ItemRowProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const categories = useCategories();
  const activeItemId = useActiveItemId();
  const isSelected = activeItemId === item.id;
  const [ctxMenu, setCtxMenu] = useState<ItemContextMenuState | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionSheetOpen, setActionSheetOpen] = useState(false);
  const [actionSheetLongPress, setActionSheetLongPress] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipeThresholdRef = useRef(false);
  const category = item.category_id
    ? categories.data?.find((c) => c.id === item.category_id)
    : undefined;
  const note = item.description ?? '';
  const index = query ? note.toLowerCase().indexOf(query.toLowerCase()) : -1;
  const done = item.status === 'done';
  const time = itemClock(item);
  const priority = effectivePriority(item);
  const quad = itemQuadrant(item);
  const sub = subtaskProgress(item);
  const reminder = formatReminderShort(item.reminder_at);
  const tags = item.tags ?? [];
  const isRecurring = Boolean(item.rrule || item.series_id);

  const hasMeta =
    Boolean(category) ||
    tags.length > 0 ||
    Boolean(sub) ||
    isRecurring ||
    Boolean(reminder) ||
    Boolean(item.pinned);

  const canSwipe = isMobile && item.status !== 'cancelled' && !compact;
  const showSkipSwipe = isRecurring && Boolean(onToggleCancelled);
  const maxLeft = onMoveTomorrow || showSkipSwipe ? 132 : 72;

  const [swipeX, setSwipeX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const [openSide, setOpenSide] = useState(false);
  const didSwipeRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const touchRef = useRef<{
    active: boolean;
    axis: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    baseOffset: number;
    lastDx: number;
  }>({ active: false, axis: 'none', startX: 0, startY: 0, baseOffset: 0, lastDx: 0 });

  const closeSwipe = () => {
    setOpenSide(false);
    setSwipeX(0);
  };

  useEffect(() => {
    if (!canSwipe) return;
    const onOtherOpen = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail !== item.id && openSide) closeSwipe();
    };
    window.addEventListener(SWIPE_OPEN_EVENT, onOtherOpen);
    return () => window.removeEventListener(SWIPE_OPEN_EVENT, onOtherOpen);
  }, [canSwipe, item.id, openSide]);

  useEffect(() => {
    if (!openSide) return;
    const startScrollY = window.scrollY;
    const onDocDown = (e: Event) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) {
        closeSwipe();
      }
    };
    const onScroll = () => {
      if (Math.abs(window.scrollY - startScrollY) > 6) {
        closeSwipe();
      }
    };
    document.addEventListener('touchstart', onDocDown, { passive: true });
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onDocDown);
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('scroll', onScroll);
    };
  }, [openSide]);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  useEffect(() => clearLongPress, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target instanceof Element ? e.target : null;
    if (
      target?.closest(
        '[data-drag-handle], [role="checkbox"], input, textarea, select, [data-swipe-action], [data-slot="dropdown-menu-trigger"], [data-action-sheet-trigger]',
      )
    ) {
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    // Reserve 0-32px left edge strictly for native edge-back navigation.
    if (touch.clientX <= 32) return;
    didSwipeRef.current = false;
    swipeThresholdRef.current = false;

    if (isMobile) {
      clearLongPress();
      longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        didSwipeRef.current = true;
        haptic('medium');
        setActionSheetLongPress(true);
        setActionSheetOpen(true);
      }, 450);
    }

    if (!canSwipe) return;
    touchRef.current = {
      active: true,
      axis: 'none',
      startX: touch.clientX,
      startY: touch.clientY,
      baseOffset: openSide ? -maxLeft : 0,
      lastDx: openSide ? -maxLeft : 0,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (touch && longPressStartRef.current) {
      const ldx = Math.abs(touch.clientX - longPressStartRef.current.x);
      const ldy = Math.abs(touch.clientY - longPressStartRef.current.y);
      if (ldx > 10 || ldy > 10) {
        clearLongPress();
      }
    }
    const st = touchRef.current;
    if (!st.active || e.touches.length !== 1 || !touch) return;
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;

    if (st.axis === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        st.axis = 'x';
        didSwipeRef.current = true;
        setSwiping(true);
        window.dispatchEvent(new CustomEvent(SWIPE_OPEN_EVENT, { detail: item.id }));
      } else {
        st.axis = 'y';
        st.active = false;
        return;
      }
    }

    const raw = st.baseOffset + dx;
    const next = Math.max(-maxLeft, Math.min(96, raw));
    const leftSnapThreshold = Math.min(56, maxLeft * 0.45);
    const crossed = (next >= RIGHT_TRIGGER && !busy) || next <= -leftSnapThreshold;
    if (crossed && !swipeThresholdRef.current) {
      swipeThresholdRef.current = true;
      haptic('light');
    } else if (!crossed) {
      swipeThresholdRef.current = false;
    }
    st.lastDx = next;
    setSwipeX(next);
  };

  const handleTouchEnd = () => {
    clearLongPress();
    swipeThresholdRef.current = false;
    const st = touchRef.current;
    if (!st.active) return;
    st.active = false;
    setSwiping(false);

    if (st.axis !== 'x') {
      st.axis = 'none';
      return;
    }
    const finalX = st.lastDx;
    st.axis = 'none';

    if (finalX >= RIGHT_TRIGGER && !busy) {
      setSwipeX(0);
      setOpenSide(false);
      onToggle(!done);
      return;
    }
    const leftSnapThreshold = Math.min(56, maxLeft * 0.45);
    if (finalX <= -leftSnapThreshold) {
      setSwipeX(-maxLeft);
      setOpenSide(true);
      return;
    }
    closeSwipe();
  };

  const rightActive = swipeX > 6;
  const leftActive = swipeX < -4;

  const rowContent = (
    <div
      className={cn(
        'ticket-row group relative flex items-center gap-2.5 bg-[var(--surface)] transition-[transform,background-color] duration-[220ms] ease-[var(--ease-out)] max-md:active:bg-[var(--surface-2)]',
        isSelected && 'bg-[var(--accent-soft)]/50',
        kbdSelected && 'bg-[var(--accent-soft)]/70 ring-1 ring-inset ring-[var(--accent-line)]',
        !canSwipe && 'border-t border-[var(--line-2)] first:border-t-0',
        compact ? 'min-h-10 py-1 pr-2 pl-2.5' : 'min-h-[50px] pr-2.5 pl-3 md:min-h-12',
        dragHandle && 'pl-1',
        swiping && 'transition-none',
      )}
      data-item={item.id}
      data-flip-id={!canSwipe ? item.id : undefined}
      data-priority={done ? 0 : priority}
      style={canSwipe && swipeX !== 0 ? { transform: `translate3d(${swipeX}px, 0, 0)` } : undefined}
      onContextMenu={(e) => {
        if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
          return;
        }
        e.preventDefault();
        setCtxMenu({ item, x: e.clientX, y: e.clientY });
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {dragHandle}
      {item.status === 'cancelled' ? (
        <X
          role="img"
          aria-label={t('item.cancelledAria')}
          className="size-4.5 shrink-0 text-[var(--muted)]"
        />
      ) : (
        <Tick item={item} onToggle={onToggle} busy={busy} size={compact ? 17 : 19} />
      )}
      <button
        type="button"
        data-open-item={item.id}
        aria-label={t('item.openAria', { title: item.title })}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-[5px] text-left focus-visible:-outline-offset-2',
          compact ? 'min-h-9 py-1' : 'min-h-11 py-1.5',
        )}
        onClick={() => {
          if (didSwipeRef.current) {
            didSwipeRef.current = false;
            return;
          }
          if (openSide) {
            closeSwipe();
            return;
          }
          onOpen();
        }}
      >
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'ticket-title line-clamp-2 font-medium tracking-[-0.005em] wrap-anywhere select-text transition-[color,opacity] duration-[260ms] ease-[var(--ease-out)]',
              compact ? 'text-[13px]' : 'text-[15px] md:text-[13.5px]',
              done ? 'text-[var(--muted)] opacity-75 line-through' : 'text-[var(--fg)] opacity-100',
            )}
          >
            {!done && quad !== 'q4' && (
              <span
                className="cb-badge mr-1.5 align-middle"
                style={{ color: QUADRANT_META[quad].colorVar }}
                aria-hidden
              >
                {QUADRANT_META[quad].code}
              </span>
            )}
            <span className={cn('ticket-title-text', done && 'line-through')}>{item.title}</span>
          </span>

          {index >= 0 && query && (
            <span className="mt-0.5 block truncate text-[11.5px] text-[var(--fg-2)]">
              {index > 8 && '…'}
              {note.slice(Math.max(0, index - 8), index)}
              <mark className="rounded-[2px] bg-[var(--accent-soft)] px-0.5 text-[var(--accent)]">
                {note.slice(index, index + query.length)}
              </mark>
              {note.slice(index + query.length, index + query.length + 50)}
            </span>
          )}

          {!compact && hasMeta && (
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--muted)] md:text-[11px]">
              {category && (
                <span className="inline-flex items-center gap-1 text-[var(--fg-2)]">
                  <span
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: QUADRANT_META[quad].colorVar }}
                  />
                  {category.name}
                </span>
              )}
              {tags.slice(0, 3).map((tag) => (
                <span
                  key={tag.id}
                  className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--line)] bg-[var(--surface-2)] px-1.5 py-0 text-[10.5px] font-medium text-[var(--fg-2)]"
                >
                  <span
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: tag.color || 'var(--muted)' }}
                  />
                  {tag.name}
                </span>
              ))}
              {sub && (
                <span className="inline-flex items-center gap-0.5 tabular-nums text-[var(--fg-2)]">
                  <ListChecks className="size-3" />
                  {sub.done}/{sub.total}
                </span>
              )}
              {reminder && (
                <span className="inline-flex items-center gap-0.5 tabular-nums text-[var(--q2)]">
                  <Bell
                    className="size-3"
                    fill="color-mix(in srgb, currentColor 22%, transparent)"
                  />
                  {reminder}
                </span>
              )}
              {(item.rrule || item.series_id) && (
                <span
                  className="inline-flex items-center gap-0.5 text-[var(--muted)]"
                  aria-label={t('item.recurringAria')}
                >
                  <Repeat className="size-3" />
                </span>
              )}
              {item.pinned && (
                <span
                  className="inline-flex items-center gap-0.5 text-[var(--accent)]"
                  aria-label={t('item.pinnedAria')}
                >
                  <Pin
                    className="size-3"
                    fill="color-mix(in srgb, currentColor 30%, transparent)"
                  />
                </span>
              )}
            </span>
          )}
        </span>

        {(time || trailing) && (
          <span className="shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--fg-2)] select-text">
            {time && (
              <span className="inline-block rounded-[4px] bg-[var(--surface-2)] px-1.5 py-0.5">
                {time}
              </span>
            )}
            {trailing && (
              <span className="mt-0.5 block text-[11px] text-[var(--muted)]">{trailing}</span>
            )}
          </span>
        )}
      </button>

      {isMobile ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-action-sheet-trigger="true"
          className="text-[var(--muted)]"
          aria-label={t('item.moreActionsAria', { title: item.title })}
          onClick={(e) => {
            e.stopPropagation();
            setActionSheetLongPress(false);
            setActionSheetOpen(true);
          }}
        >
          <Ellipsis className="size-4" />
        </Button>
      ) : (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="border border-transparent text-[var(--muted)] transition-[opacity,background-color,border-color,color] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[var(--line)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)] data-[state=open]:border-[var(--line)] data-[state=open]:bg-[var(--surface-2)] data-[state=open]:opacity-100 md:opacity-35 md:group-hover:opacity-100 md:focus-visible:opacity-100"
              aria-label={t('item.moreActionsAria', { title: item.title })}
            >
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          {menuOpen && (
            <DropdownMenuContent align="end" collisionPadding={8}>
              <DropdownMenuItem onSelect={onPin}>
                {item.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                {item.pinned ? t('common.unpin') : t('common.pin')}
              </DropdownMenuItem>
              {onMoveTomorrow && (
                <DropdownMenuItem onSelect={onMoveTomorrow}>
                  <Sunrise className="size-4" />
                  {t('common.moveTomorrow')}
                </DropdownMenuItem>
              )}
              {onToggleCancelled && (
                <DropdownMenuItem onSelect={onToggleCancelled}>
                  {item.status === 'cancelled' ? (
                    <RotateCcw className="size-4" />
                  ) : (
                    <Ban className="size-4" />
                  )}
                  {item.status === 'cancelled'
                    ? t(isRecurring ? 'item.restoreOccurrence' : 'common.restoreOpen')
                    : t(isRecurring ? 'item.skipOccurrence' : 'common.abandon')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 className="size-4" />
                {t('common.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          )}
        </DropdownMenu>
      )}
      {actionSheetOpen && (
        <ItemActionSheet
          item={item}
          open={actionSheetOpen}
          openedByLongPress={actionSheetLongPress}
          onOpenChange={(next) => {
            setActionSheetOpen(next);
            if (!next) setActionSheetLongPress(false);
          }}
          onDelete={onDelete}
        />
      )}
      {ctxMenu && (
        <ItemContextMenu
          state={ctxMenu}
          onClose={() => setCtxMenu(null)}
          onOpen={onOpen}
          onDelete={onDelete}
        />
      )}
    </div>
  );

  if (!canSwipe) return rowContent;

  return (
    <div
      ref={rootRef}
      data-flip-id={item.id}
      data-swipe-open={openSide ? 'true' : undefined}
      className="ticket-row-wrap relative overflow-hidden border-t border-[var(--line-2)] first:border-t-0"
    >
      {/* Right-swipe complete cue */}
      {rightActive && (
        <div
          aria-hidden
          className={cn(
            'absolute inset-y-0 left-0 flex w-24 items-center pl-4 text-[var(--accent-fg)] transition-colors',
            swipeX >= RIGHT_TRIGGER ? 'bg-[var(--success)]' : 'bg-[var(--success)]/75',
          )}
        >
          {done ? <RotateCcw className="size-5 stroke-[2.2]" /> : <Check className="size-5 stroke-[2.5]" />}
        </div>
      )}

      {/* Left-swipe action buttons */}
      {leftActive && (
        <div className="absolute inset-y-0 right-0 flex items-stretch md:hidden">
          {onMoveTomorrow ? (
            <button
              type="button"
              data-swipe-action="tomorrow"
              onClick={() => {
                closeSwipe();
                onMoveTomorrow();
              }}
              className="flex w-[64px] flex-col items-center justify-center gap-0.5 bg-[var(--q3)] text-[11px] font-semibold text-[var(--accent-fg)] active:brightness-90"
            >
              <Sunrise className="size-4" />
              <span>{t('common.tomorrow')}</span>
            </button>
          ) : showSkipSwipe ? (
            <button
              type="button"
              data-swipe-action="skip-once"
              onClick={() => {
                closeSwipe();
                onToggleCancelled?.();
              }}
              className="flex w-[64px] flex-col items-center justify-center gap-0.5 bg-[var(--q3)] text-[11px] font-semibold text-[var(--accent-fg)] active:brightness-90"
            >
              <Ban className="size-4" />
              <span>{t('item.skipOnce')}</span>
            </button>
          ) : null}
          <button
            type="button"
            data-swipe-action="delete"
            onClick={() => {
              closeSwipe();
              onDelete();
            }}
            className="flex w-[68px] flex-col items-center justify-center gap-0.5 bg-[var(--error)] text-[11px] font-semibold text-[var(--accent-fg)] active:brightness-90"
          >
            <Trash2 className="size-4" />
            <span>{t('common.delete')}</span>
          </button>
        </div>
      )}

      {rowContent}
    </div>
  );
}

function areItemRowPropsEqual(prev: ItemRowProps, next: ItemRowProps): boolean {
  if (
    prev.busy !== next.busy ||
    prev.compact !== next.compact ||
    prev.kbdSelected !== next.kbdSelected ||
    prev.query !== next.query ||
    prev.trailing !== next.trailing ||
    Boolean(prev.dragHandle) !== Boolean(next.dragHandle)
  ) {
    return false;
  }
  const a = prev.item;
  const b = next.item;
  if (a === b) return true;
  const prevSubs = a.subtasks ?? [];
  const nextSubs = b.subtasks ?? [];
  if (prevSubs.length !== nextSubs.length) return false;
  let prevDone = 0;
  let nextDone = 0;
  for (let i = 0; i < prevSubs.length; i++) {
    if (prevSubs[i]?.done) prevDone++;
    if (nextSubs[i]?.done) nextDone++;
  }
  if (prevDone !== nextDone) return false;

  const prevTags = a.tags ?? [];
  const nextTags = b.tags ?? [];
  if (prevTags !== nextTags) {
    if (prevTags.length !== nextTags.length) return false;
    for (let i = 0; i < prevTags.length; i++) {
      if (
        prevTags[i]?.id !== nextTags[i]?.id ||
        prevTags[i]?.name !== nextTags[i]?.name ||
        prevTags[i]?.color !== nextTags[i]?.color
      ) {
        return false;
      }
    }
  }

  return (
    a.id === b.id &&
    a.updated_at === b.updated_at &&
    a.status === b.status &&
    a.title === b.title &&
    a.description === b.description &&
    a.priority === b.priority &&
    a.important === b.important &&
    a.urgent === b.urgent &&
    a.inbox === b.inbox &&
    a.pinned === b.pinned &&
    a.date_local === b.date_local &&
    a.category_id === b.category_id &&
    a.starts_at === b.starts_at &&
    a.reminder_at === b.reminder_at &&
    a.rrule === b.rrule &&
    a.series_id === b.series_id
  );
}

export const ItemRow = memo(ItemRowImpl, areItemRowPropsEqual);
