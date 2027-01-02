import { useEffect, useRef, useState } from 'react';
import { Ban, Pin, PinOff, Repeat, RotateCcw, Timer, Trash2, Watch, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Item } from '@today/shared';
import { itemClock } from '@/lib/schedule';
import { api, formatUserError, type ItemPatchBody } from '@/lib/api';
import { keys, useDeleteItem, usePatchItem, useSetItemStatus, useStartFocus } from '@/lib/queries';
import { haptic } from '@/lib/haptics';
import { useI18n } from '@/lib/i18n';
import { isFinePointer, useModalHistory } from '@/lib/useModalHistory';
import { Button } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { ScheduleFields } from './ScheduleFields';
import { TimePicker } from './TimePicker';
import { CategoryPicker } from './CategoryPicker';
import { TaskMetaFields } from './TaskMetaFields';
import { SubtasksPanel } from './SubtasksPanel';
import { Separator } from '@/components/ui/separator';
import { Toggle } from './Toggle';
import { useConfirm } from './Confirm';
import { cn } from '@/lib/utils';

function sameIds(a: string[] | undefined, b: string[] | undefined) {
  const aa = [...(a ?? [])].sort();
  const bb = [...(b ?? [])].sort();
  return aa.length === bb.length && aa.every((v, i) => v === bb[i]);
}

// Compute only fields changed from the loaded item so background refreshes do not clobber drafts.
function changes(row: Item, draft: ItemPatchBody) {
  const next: ItemPatchBody = {};
  if (draft.title !== undefined && draft.title.trim() !== row.title)
    next.title = draft.title.trim();
  if (draft.description !== undefined && draft.description.trim() !== (row.description ?? ''))
    next.description = draft.description.trim();
  if (draft.date !== undefined && draft.date !== row.date_local) next.date = draft.date;
  if (draft.category_id !== undefined && draft.category_id !== (row.category_id ?? ''))
    next.category_id = draft.category_id;
  if (draft.pinned !== undefined && draft.pinned !== row.pinned) next.pinned = draft.pinned;
  if (draft.priority !== undefined && draft.priority !== (row.priority ?? 0))
    next.priority = draft.priority;
  if (draft.important !== undefined && draft.important !== Boolean(row.important))
    next.important = draft.important;
  if (draft.urgent !== undefined && draft.urgent !== Boolean(row.urgent))
    next.urgent = draft.urgent;
  if (draft.inbox !== undefined && draft.inbox !== Boolean(row.inbox)) next.inbox = draft.inbox;
  if (draft.reminder_at !== undefined && (draft.reminder_at ?? null) !== (row.reminder_at ?? null))
    next.reminder_at = draft.reminder_at;
  if (
    draft.tag_ids !== undefined &&
    !sameIds(
      draft.tag_ids,
      (row.tags ?? []).map((t) => t.id),
    )
  ) {
    next.tag_ids = draft.tag_ids;
  }
  const rule = draft.rrule?.trim() ?? row.rrule ?? '';
  const clock = (draft.time ?? itemClock(row)) || (rule ? '09:00' : '');
  if (clock !== itemClock(row)) next.time = clock;
  if (rule !== (row.rrule ?? '')) next.rrule = rule;
  return next;
}

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 768px)');
    const onChange = () => setDesktop(mql.matches);
    onChange();
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);
  return desktop;
}

export function ItemDrawer({
  id,
  mode = 'sheet',
  onClose,
}: {
  id: string;
  mode?: 'sheet' | 'docked';
  onClose: (nextId?: string) => void;
}) {
  const item = useQuery({ queryKey: keys.item(id), queryFn: () => api.item(id) });
  const patch = usePatchItem(id);
  const remove = useDeleteItem();
  const setStatus = useSetItemStatus();
  const startFocus = useStartFocus();
  const { t } = useI18n();
  const confirm = useConfirm();
  const client = useQueryClient();
  const isDesktop = useIsDesktop();
  const isDocked = mode === 'docked';
  const [draft, setDraft] = useState<ItemPatchBody>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [dockWidth, setDockWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem('today-detail-width'));
      if (Number.isFinite(saved) && saved >= 320 && saved <= 560) return saved;
    } catch {
      // Ignore storage access errors.
    }
    return 380;
  });
  const [resizing, setResizing] = useState(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const persistDockWidth = (width: number) => {
    try {
      window.localStorage.setItem('today-detail-width', String(width));
    } catch {
      // Ignore storage access errors.
    }
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    resizeCleanupRef.current?.();
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      target.setPointerCapture?.(pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support.
    }
    const startX = e.clientX;
    const startWidth = dockWidth;
    let latest = startWidth;
    setResizing(true);

    const onMove = (moveEvent: PointerEvent) => {
      const delta = startX - moveEvent.clientX;
      latest = Math.min(560, Math.max(320, Math.round(startWidth + delta)));
      setDockWidth(latest);
    };
    const cleanup = () => {
      setResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        target.releasePointerCapture?.(pointerId);
      } catch {
        // Ignore if pointer already released.
      }
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };
    const onUp = () => {
      cleanup();
      persistDockWidth(latest);
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const delta = e.key === 'ArrowLeft' ? 20 : -20;
    const next = Math.min(560, Math.max(320, dockWidth + delta));
    setDockWidth(next);
    persistDockWidth(next);
  };

  useEffect(() => {
    setDraft({});
    setSaveError('');
  }, [id]);

  const row = item.data;
  const title = draft.title ?? row?.title ?? '';
  const pinned = draft.pinned ?? row?.pinned ?? false;
  const pending = row ? changes(row, draft) : {};
  const dirty = Object.keys(pending).length > 0;
  const reschedule = Boolean(
    row?.rrule && (pending.date !== undefined || pending.rrule !== undefined),
  );

  function change(values: ItemPatchBody) {
    setDraft((current) => ({ ...current, ...values }));
    setSaveError('');
  }

  async function save(nextId?: string) {
    if (saving || remove.isPending) return;
    if (row && !title.trim()) {
      setSaveError(t('drawer.titleRequired'));
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      if (
        reschedule &&
        !(await confirm(
          t('drawer.repeatConfirmTitle'),
          t('drawer.repeatConfirmDesc'),
        ))
      ) {
        return;
      }
      if (Object.keys(pending).length > 0) {
        await patch.mutateAsync({ id, patch: pending });
      }
      if (nextId) {
        const master = await client.fetchQuery({
          queryKey: keys.item(nextId),
          queryFn: () => api.item(nextId),
          retry: false,
        });
        if (!master.rrule) {
          setSaveError(t('drawer.seriesStopped'));
          return;
        }
      }
      onClose(nextId);
    } catch (error) {
      setSaveError(formatUserError(error));
    } finally {
      setSaving(false);
    }
  }

  async function requestDismiss() {
    if (saving || remove.isPending) return;
    if (dirty) {
      const discard = await confirm(t('drawer.discardTitle'), t('drawer.discardDesc'), true);
      if (!discard) return;
    }
    onClose();
  }

  useModalHistory(!isDocked, () => {
    void requestDismiss();
  }, 'item-drawer');

  const currentInbox = draft.inbox ?? Boolean(row?.inbox);

  const handleClose = (nextId?: string) => {
    if (nextId) {
      onClose(nextId);
      return;
    }
    onClose();
  };

  const titleHeader = row ? (
    <div
      className={cn(
        'flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line-2)] px-4',
        isDesktop || isDocked ? 'py-3' : 'pt-1 pb-2.5',
        isDesktop && !isDocked && 'pr-12',
      )}
    >
      <Input
        disabled={saving}
        aria-label={t('drawer.titleAria')}
        aria-invalid={!title.trim()}
        value={title}
        onChange={(e) => change({ title: e.target.value })}
        maxLength={200}
        className="min-w-0 flex-1 border-transparent px-1 font-semibold md:text-[15px]"
      />
      {isDocked && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('common.close')}
          onClick={() => void requestDismiss()}
          className="shrink-0"
        >
          <X className="size-4" />
        </Button>
      )}
    </div>
  ) : null;

  const contentInner = row ? (
    <>
      {isDocked ? (
        titleHeader
      ) : (
        <SheetHeader
          className={cn(
            'shrink-0 border-b border-[var(--line-2)] px-4',
            isDesktop ? 'py-3 pr-12' : 'pt-1 pb-2.5',
          )}
        >
          <Input
            disabled={saving}
            aria-label={t('drawer.titleAria')}
            aria-invalid={!title.trim()}
            value={title}
            onChange={(e) => change({ title: e.target.value })}
            maxLength={200}
            className="border-transparent px-1 font-semibold md:text-[15px]"
          />
        </SheetHeader>
      )}
      <fieldset
        disabled={saving}
        className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto px-4 pt-3 pb-3"
      >
              {!currentInbox &&
                (row.series_id ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12.5px] tabular-nums text-ctl-fg">{row.date_local}</span>
                    <TimePicker
                      value={draft.time ?? itemClock(row)}
                      onChange={(time) => change({ time })}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ml-auto"
                      onClick={() => void save(row.series_id)}
                    >
                      <Repeat /> {t('drawer.editSeries')}
                    </Button>
                  </div>
                ) : (
                  <ScheduleFields
                    date={draft.date ?? row.date_local}
                    time={draft.time ?? itemClock(row)}
                    repeat={draft.rrule ?? row.rrule ?? ''}
                    onDate={(date) => change({ date, inbox: !date })}
                    onTime={(time) => change({ time })}
                    onRepeat={(rrule) => change({ rrule })}
                  />
                ))}
              {row.status === 'open' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      haptic('light');
                      startFocus.mutate({
                        item_id: row.id,
                        title: title.trim() || row.title,
                        mode: 'countdown',
                        duration_sec: 1500,
                      });
                    }}
                  >
                    <Timer className="size-3.5 text-[var(--accent)]" />
                    {t('focus.start25')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      haptic('light');
                      startFocus.mutate({
                        item_id: row.id,
                        title: title.trim() || row.title,
                        mode: 'stopwatch',
                      });
                    }}
                  >
                    <Watch className="size-3.5" />
                    {t('focus.startStopwatch')}
                  </Button>
                </div>
              )}
              {row.rrule && (
                <p className="text-[11.5px] text-ctl-fg">{t('drawer.seriesSyncHint')}</p>
              )}
              {row.carried_from && (
                <p className="text-[11.5px] text-ctl-fg">
                  {t('drawer.carriedFrom', { date: row.carried_from })}
                </p>
              )}
              <CategoryPicker
                value={draft.category_id ?? row.category_id ?? ''}
                onChange={(category_id) => change({ category_id })}
              />
              <TaskMetaFields
                values={{
                  priority: draft.priority ?? row.priority ?? 0,
                  important: draft.important ?? Boolean(row.important),
                  urgent: draft.urgent ?? Boolean(row.urgent),
                  inbox: currentInbox,
                  reminder_at:
                    draft.reminder_at !== undefined ? draft.reminder_at : (row.reminder_at ?? null),
                  tag_ids: draft.tag_ids ?? (row.tags ?? []).map((t) => t.id),
                }}
                onChange={(metaPatch) => {
                  const combined: ItemPatchBody = { ...metaPatch };
                  if (metaPatch.inbox) combined.date = '';
                  change(combined);
                }}
              />
              <SubtasksPanel key={row.id} item={row} />
              <textarea
                aria-label={t('common.note')}
                value={draft.description ?? row.description ?? ''}
                rows={4}
                placeholder={t('common.note')}
                onChange={(e) => change({ description: e.target.value })}
                className="notes"
              />
              <Separator />
              <Toggle
                label={t('common.pin')}
                checked={pinned}
                onChange={(next) => change({ pinned: next })}
                icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              />
            </fieldset>
            {saveError && (
              <InlineAlert variant="inline" className="mx-4 mb-2 shrink-0">
                {saveError}
              </InlineAlert>
            )}
            <div
              className={cn(
                'flex shrink-0 items-center justify-between gap-2 border-t border-[var(--line-2)] bg-[var(--surface)] px-4',
                isDesktop
                  ? 'pt-3 pb-[max(12px,env(safe-area-inset-bottom))]'
                  : 'pt-3 pb-[var(--safe-bottom)]',
              )}
            >
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="destructiveOutline"
                  size={isDesktop ? 'sm' : 'default'}
                  aria-label={t('drawer.deleteTaskAria')}
                  disabled={saving || remove.isPending || patch.isPending || setStatus.isPending}
                  onClick={() => remove.mutate(row, { onSuccess: () => handleClose() })}
                >
                  <Trash2 className="size-3.5" /> {t('common.delete')}
                </Button>
                {Boolean(row.rrule || row.series_id) && (
                  <Button
                    type="button"
                    variant="outline"
                    size={isDesktop ? 'sm' : 'default'}
                    disabled={saving || remove.isPending || patch.isPending || setStatus.isPending}
                    onClick={() =>
                      setStatus.mutate({
                        item: row,
                        status: row.status === 'cancelled' ? 'open' : 'cancelled',
                      })
                    }
                  >
                    {row.status === 'cancelled' ? (
                      <RotateCcw className="size-3.5" />
                    ) : (
                      <Ban className="size-3.5" />
                    )}
                    {row.status === 'cancelled'
                      ? t('item.restoreOccurrence')
                      : t('item.skipOccurrence')}
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {dirty && (
                  <span role="status" className="hidden text-[11px] text-[var(--muted)] sm:inline">
                    {t('common.unsaved')}
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size={isDesktop ? 'sm' : 'default'}
                  disabled={saving}
                  onClick={() => handleClose()}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  size={isDesktop ? 'sm' : 'default'}
                  className={isDesktop ? undefined : 'min-w-[88px]'}
                  onClick={() => void save()}
                  disabled={saving || remove.isPending}
                >
                  {saving ? t('common.saving') : t('common.save')}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col gap-4 p-4">
            {isDocked && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('common.close')}
                  onClick={() => void requestDismiss()}
                >
                  <X className="size-4" />
                </Button>
              </div>
            )}
            {item.error ? (
              <InlineAlert variant="inline" className="pr-8 text-[13px]">
                {formatUserError(item.error)}
              </InlineAlert>
            ) : (
              <div className="space-y-4" role="status" aria-label={t('drawer.loadingAria')}>
                <div className="border-b border-[var(--line-2)] pb-3 pr-8">
                  <Skeleton className="h-6 w-3/4" />
                </div>
                <div className="flex items-center gap-2">
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-8 w-24" />
                </div>
                <Skeleton className="h-8 w-full" />
                <div className="grid grid-cols-2 gap-2 rounded-[8px] border border-[var(--line)] bg-[var(--card-2)] p-3">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
                <Skeleton className="h-24 w-full" />
              </div>
            )}
          </div>
        );

  if (isDocked) {
    return (
      <aside
        aria-label={t('drawer.panelAria')}
        data-drawer="item"
        style={{ width: `${dockWidth}px` }}
        className={cn(
          'relative hidden xl:sticky xl:top-[var(--desktop-top-offset)] xl:flex xl:h-[calc(var(--app-vh)-var(--desktop-top-offset)+var(--bottom-fix,0px))] xl:shrink-0 xl:flex-col xl:overflow-hidden xl:border-l xl:border-[var(--line)] xl:bg-[var(--surface)] xl:pr-[env(safe-area-inset-right)]',
          resizing && 'select-none',
        )}
      >
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t('drawer.resizeAria')}
          aria-valuemin={320}
          aria-valuemax={560}
          aria-valuenow={dockWidth}
          onPointerDown={startResize}
          onKeyDown={handleResizeKeyDown}
          className={cn(
            'absolute inset-y-0 left-0 z-20 w-[6px] -translate-x-1/2 cursor-col-resize transition-colors hover:bg-[var(--accent)]/40 focus-visible:bg-[var(--accent)]/55 focus-visible:outline-none',
            resizing && 'bg-[var(--accent)]/55',
          )}
        />
        {contentInner}
      </aside>
    );
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) void requestDismiss();
      }}
    >
      <SheetContent
        side={isDesktop ? 'right' : 'bottom'}
        showCloseButton={isDesktop}
        data-drawer="item"
        aria-label={t('drawer.panelAria')}
        onOpenAutoFocus={(e) => {
          if (!isFinePointer()) {
            e.preventDefault();
          }
        }}
        className={cn(
          'flex flex-col gap-0 overflow-hidden bg-[var(--surface)] p-0',
          isDesktop
            ? 'h-[calc(var(--app-vh)+var(--bottom-fix,0px))] w-[min(460px,100vw)] max-w-none pt-[var(--desktop-top-offset)] pr-[env(safe-area-inset-right)] sm:max-w-none'
            : 'max-h-[min(88dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))] rounded-t-[20px]',
        )}
      >
        <SheetTitle className="sr-only">{t('drawer.panelAria')}</SheetTitle>
        <SheetDescription className="sr-only">{t('drawer.sheetDesc')}</SheetDescription>
        {contentInner}
      </SheetContent>
    </Sheet>
  );
}
