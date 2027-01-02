import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { ArrowRightLeft, ChevronRight, GripVertical, LayoutGrid, Plus } from 'lucide-react';
import { toast } from 'sonner';
import type { Item, MatrixPayload, QuadrantKey } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { translate, useI18n } from '@/lib/i18n';
import { isoDate, tomorrow } from '@/lib/schedule';
import { buildQuickCreateFields } from '@/lib/useParsedTitle';
import { flagsForQuadrant, QUADRANT_META, QUADRANT_ORDER } from '@/lib/priority';
import { useCategories, useItemActions, useMatrix, useRefreshLists, useUndo } from '@/lib/queries';
import { useItemDialog } from '@/lib/itemDialog';
import { captureElementRects, playFlipTransitions } from '@/lib/overdrive';
import { ItemActionSheet } from '@/components/ItemActionSheet';
import { ItemContextMenu, type ItemContextMenuState } from '@/components/ItemContextMenu';
import { Tick } from '@/components/Tick';
import { Button } from '@/components/ui/button';
import { Collapsible } from '@/components/ui/collapsible';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

function QuadAccentBar({ colorVar }: { colorVar: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: colorVar }}
    />
  );
}

export type MatrixTimeGroupKey = 'overdue' | 'today' | 'tomorrow' | 'scheduled' | 'none';

export interface MatrixTimeGroup {
  key: MatrixTimeGroupKey;
  label: string;
  items: Item[];
}

const TIME_GROUP_ORDER: Array<{ key: MatrixTimeGroupKey; label: string }> = [
  { key: 'overdue', get label() { return translate('matrix.groupOverdue'); } },
  { key: 'today', get label() { return translate('matrix.groupToday'); } },
  { key: 'tomorrow', get label() { return translate('matrix.groupTomorrow'); } },
  { key: 'scheduled', get label() { return translate('matrix.groupScheduled'); } },
  { key: 'none', get label() { return translate('matrix.groupNone'); } },
];

export function groupMatrixByTime(items: Item[], todayKey: string): MatrixTimeGroup[] {
  const tomorrowKey = tomorrow(todayKey);
  const buckets: Record<MatrixTimeGroupKey, Item[]> = {
    overdue: [],
    today: [],
    tomorrow: [],
    scheduled: [],
    none: [],
  };
  for (const it of items) {
    if (it.inbox || !it.date_local) buckets.none.push(it);
    else if (it.date_local < todayKey) buckets.overdue.push(it);
    else if (it.date_local === todayKey) buckets.today.push(it);
    else if (it.date_local === tomorrowKey) buckets.tomorrow.push(it);
    else buckets.scheduled.push(it);
  }
  return TIME_GROUP_ORDER.map((g) => ({ key: g.key, label: g.label, items: buckets[g.key] })).filter(
    (g) => g.items.length > 0,
  );
}

function MatrixCard({
  item,
  currentQuad,
  onOpen,
  onToggle,
  onMove,
  onContextMenu,
  onLongPress,
  busy,
}: {
  item: Item;
  currentQuad: QuadrantKey;
  onOpen: () => void;
  onToggle: (done: boolean) => void;
  onMove: (target: QuadrantKey) => void;
  onContextMenu?: (e: React.MouseEvent, item: Item) => void;
  onLongPress?: (item: Item) => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: item.id,
    data: { item },
  });
  const done = item.status === 'done';
  const lpTimerRef = useRef<number | null>(null);
  const lpStartRef = useRef<{ x: number; y: number } | null>(null);
  const clearLp = () => {
    if (lpTimerRef.current !== null) {
      window.clearTimeout(lpTimerRef.current);
      lpTimerRef.current = null;
    }
    lpStartRef.current = null;
  };
  useEffect(() => clearLp, []);

  return (
    <div
      ref={setNodeRef}
      data-flip-id={item.id}
      style={
        transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined
      }
      onTouchStart={(e) => {
        if (!onLongPress || e.touches.length !== 1) return;
        const t = e.touches[0];
        if (!t) return;
        clearLp();
        lpStartRef.current = { x: t.clientX, y: t.clientY };
        lpTimerRef.current = window.setTimeout(() => {
          lpTimerRef.current = null;
          onLongPress(item);
        }, 450);
      }}
      onTouchMove={(e) => {
        const t = e.touches[0];
        if (!t || !lpStartRef.current) return;
        if (
          Math.abs(t.clientX - lpStartRef.current.x) > 10 ||
          Math.abs(t.clientY - lpStartRef.current.y) > 10
        ) {
          clearLp();
        }
      }}
      onTouchEnd={clearLp}
      onTouchCancel={clearLp}
      onContextMenu={(e) => {
        if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
          return;
        }
        onContextMenu?.(e, item);
      }}
      className={cn(
        'group/card flex items-center gap-2 rounded-[6px] px-1.5 py-2 transition-colors duration-[160ms] ease-[var(--ease-out)]',
        isDragging && 'opacity-35',
        !isDragging && 'hover:bg-[var(--surface-2)]/70',
      )}
    >
      <button
        type="button"
        aria-label={t('matrix.dragAria', { title: item.title })}
        className="-ml-0.5 grid min-h-6 min-w-6 shrink-0 touch-none place-items-center text-[var(--faint)] transition-colors hover:text-[var(--fg-2)]"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3.5" />
      </button>
      <Tick item={item} onToggle={onToggle} size={16} busy={busy} />
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          'min-w-0 flex-1 truncate text-left text-[12.5px] font-medium',
          done ? 'text-[var(--muted)] line-through' : 'text-[var(--fg)]',
        )}
      >
        {item.title}
      </button>
      {item.date_local && (
        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--muted)]">
          {item.date_local.slice(5)}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('matrix.moveMenuAria', { title: item.title })}
            className="relative grid size-7 shrink-0 place-items-center rounded-[4px] text-[var(--muted)] after:absolute after:-inset-1.5 after:content-[''] hover:bg-[var(--surface-2)] hover:text-[var(--fg)] md:size-6 md:after:hidden"
          >
            <ArrowRightLeft className="size-3.5 md:size-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          {QUADRANT_ORDER.filter((q) => q !== currentQuad).map((target) => (
            <DropdownMenuItem key={target} onSelect={() => onMove(target)}>
              <span
                className="size-2 rounded-[2px]"
                style={{ backgroundColor: QUADRANT_META[target].colorVar }}
              />
              {t('matrix.moveTo', {
                code: QUADRANT_META[target].code,
                label: QUADRANT_META[target].shortLabel,
              })}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function QuadrantCell({
  quad,
  items,
  todayKey,
  onAdd,
  onOpen,
  onToggle,
  onMove,
  onContextMenu,
  onLongPress,
  busyFor,
  className,
}: {
  quad: QuadrantKey;
  items: Item[];
  todayKey: string;
  onAdd: (quad: QuadrantKey, title: string) => Promise<void>;
  onOpen: (id: string) => void;
  onToggle: (item: Item, done: boolean) => void;
  onMove: (item: Item, target: QuadrantKey) => void;
  onContextMenu?: (e: React.MouseEvent, item: Item) => void;
  onLongPress?: (item: Item) => void;
  busyFor: (item: Item) => boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const meta = QUADRANT_META[quad];
  const { setNodeRef, isOver } = useDroppable({ id: quad });
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timeGroups = groupMatrixByTime(items, todayKey);
  const useTimeGroups = items.length > 2 && timeGroups.length >= 2;

  useEffect(() => {
    if (composing) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [composing]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.trim();
    if (!title || adding) return;
    setAdding(true);
    try {
      await onAdd(quad, title);
      setDraft('');
      requestAnimationFrame(() => inputRef.current?.focus());
    } finally {
      setAdding(false);
    }
  };

  const openComposer = () => {
    setComposing(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <section
      ref={setNodeRef}
      aria-label={meta.label}
      className={cn(
        'matrix-quad group relative flex min-h-[200px] flex-col overflow-hidden transition-[background-color,box-shadow,border-color] duration-[220ms] ease-[var(--ease-out)] md:min-h-0',
        `matrix-quad-${quad}`,
        isOver && 'quad-drop-active',
        className,
      )}
      style={
        {
          '--quad-color': meta.colorVar,
          '--quad-soft': meta.softVar,
          backgroundColor: isOver ? meta.softVar : undefined,
          boxShadow: isOver ? `inset 0 0 0 1.5px ${meta.colorVar}` : undefined,
        } as React.CSSProperties
      }
    >
      <header
        className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line-2)] px-4 py-2.5 sm:px-5 sm:py-3"
        style={{ backgroundColor: meta.softVar }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <QuadAccentBar colorVar={meta.colorVar} />
          <h2
            className="truncate text-[13.5px] font-semibold tracking-[-0.015em]"
            style={{ color: meta.colorVar }}
          >
            {meta.label}
          </h2>
          {items.length > 0 && (
            <span
              className="rounded-full px-1.5 py-0.5 font-mono text-[11px] leading-none font-semibold tabular-nums"
              style={{
                color: meta.colorVar,
                backgroundColor: 'color-mix(in srgb, var(--surface) 75%, transparent)',
              }}
            >
              {items.length}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => (composing && !draft.trim() ? setComposing(false) : openComposer())}
          aria-label={t('matrix.addToAria', { label: meta.label })}
          className={cn(
            'relative inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-transparent text-[var(--muted)] transition-[opacity,background-color,border-color,color,transform] duration-[200ms] ease-[var(--ease-out)] after:absolute after:-inset-2 hover:border-[var(--line)] hover:bg-[var(--surface)] hover:text-[var(--fg)] active:scale-95',
            items.length === 0 && !composing
              ? 'opacity-55 hover:opacity-100 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100'
              : 'opacity-70 hover:opacity-100',
          )}
        >
          <Plus className="size-4" />
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col px-3.5 pt-2 pb-3 sm:px-4 sm:pt-2.5 sm:pb-3.5">

      <Collapsible open={composing} className="relative z-10">
        <form onSubmit={submit} className="mb-3 flex items-center gap-1.5">
            <Input
              ref={inputRef}
              aria-label={t('matrix.addInputAria', { label: meta.label })}
              placeholder={t('matrix.addPlaceholder')}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setDraft('');
                  setComposing(false);
                }
              }}
              onBlur={() => {
                if (!draft.trim() && !adding) setComposing(false);
              }}
              tabIndex={composing ? 0 : -1}
              className="h-8 flex-1 bg-[var(--bg)] text-[12.5px]"
            />
            {draft.trim() && (
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={adding}
                className="h-8 px-2.5 text-[12px]"
              >
                {t('common.add')}
              </Button>
            )}
          </form>
      </Collapsible>

      <div
        className="relative z-10 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain"
        onClick={(e) => {
          if (e.target === e.currentTarget && items.length === 0 && !composing) {
            openComposer();
          }
        }}
      >
        {items.length === 0 && !composing ? (
          <div className="flex flex-1 items-center justify-center">
            <button
              type="button"
              onClick={openComposer}
              aria-label={t('matrix.addTaskAria', { label: meta.label })}
              className="quad-empty-trigger inline-flex size-10 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface-2)]/55 text-[var(--muted)] transition-[transform,border-color,background-color,color,box-shadow,opacity] duration-[220ms] ease-[var(--ease-out)] active:scale-95"
            >
              <Plus className="size-4" />
            </button>
          </div>
        ) : useTimeGroups ? (
          <div className="shrink-0 space-y-2.5">
            {timeGroups.map((grp) => {
              const collapsed = Boolean(collapsedGroups[grp.key]);
              return (
                <div key={grp.key} className="shrink-0 space-y-1.5">
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    onClick={() =>
                      setCollapsedGroups((cur) => ({ ...cur, [grp.key]: !cur[grp.key] }))
                    }
                    className="flex items-center gap-1 px-0.5 text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--fg-2)]"
                  >
                    <ChevronRight
                      className={cn(
                        'size-3 transition-transform duration-150',
                        !collapsed && 'rotate-90',
                      )}
                    />
                    <span className={cn(grp.key === 'overdue' && 'text-[var(--error)]')}>
                      {grp.label} · {grp.items.length}
                    </span>
                  </button>
                  {!collapsed && (
                    <div className="divide-y divide-[var(--line-2)]">
                      {grp.items.map((item) => (
                        <MatrixCard
                          key={item.id}
                          item={item}
                          currentQuad={quad}
                          onOpen={() => onOpen(item.id)}
                          onToggle={(done) => onToggle(item, done)}
                          onMove={(target) => onMove(item, target)}
                          onContextMenu={onContextMenu}
                          onLongPress={onLongPress}
                          busy={busyFor(item)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="shrink-0 divide-y divide-[var(--line-2)]">
            {items.map((item) => (
              <MatrixCard
                key={item.id}
                item={item}
                currentQuad={quad}
                onOpen={() => onOpen(item.id)}
                onToggle={(done) => onToggle(item, done)}
                onMove={(target) => onMove(item, target)}
                onContextMenu={onContextMenu}
                onLongPress={onLongPress}
                busy={busyFor(item)}
              />
            ))}
          </div>
        )}
      </div>
      </div>
    </section>
  );
}

export default function MatrixPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const [includeDone, setIncludeDone] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [activeQuad, setActiveQuad] = useState<QuadrantKey>('q1');
  const [activeItem, setActiveItem] = useState<Item | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ItemContextMenuState | null>(null);
  const [actionSheetItem, setActionSheetItem] = useState<Item | null>(null);
  const todayKey = isoDate(new Date());

  const queryClient = useQueryClient();
  const matrix = useMatrix(includeDone, categoryId);
  const categories = useCategories();
  const refresh = useRefreshLists();
  const { openItem } = useItemDialog();
  const actions = useItemActions();
  const undo = useUndo();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const data = matrix.data;
  const buckets: Record<QuadrantKey, Item[]> = {
    q1: data?.q1 ?? [],
    q2: data?.q2 ?? [],
    q3: data?.q3 ?? [],
    q4: data?.q4 ?? [],
  };
  const flipSnapshotRef = useRef<Map<string, DOMRect> | null>(null);
  const matrixSig = QUADRANT_ORDER.map((q) =>
    buckets[q].map((it) => `${it.id}:${it.status}`).join(','),
  ).join('|');

  useLayoutEffect(() => {
    const prev = flipSnapshotRef.current;
    if (!prev) return;
    flipSnapshotRef.current = null;
    playFlipTransitions(prev);
  }, [matrixSig]);

  const handleAdd = async (quad: QuadrantKey, raw: string) => {
    try {
      const fields = await buildQuickCreateFields(raw);
      const flags = flagsForQuadrant(quad);
      await api.create({
        title: fields.title,
        date: '',
        inbox: true,
        category_id: fields.category_id || categoryId || undefined,
        ...(fields.priority !== undefined
          ? {
              priority: fields.priority,
              important: fields.important,
              urgent: fields.urgent,
            }
          : flags),
      });
      await refresh();
      toast.success(t('matrix.addedTo', { label: QUADRANT_META[quad].label }));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const moveItemToQuad = (item: Item, targetQuad: QuadrantKey) => {
    const flags = flagsForQuadrant(targetQuad);
    if (
      Boolean(item.important) === flags.important &&
      Boolean(item.urgent) === flags.urgent &&
      (item.priority ?? 0) === flags.priority
    ) {
      return;
    }
    flipSnapshotRef.current = captureElementRects();
    const snapshot = queryClient.getQueriesData<MatrixPayload>({ queryKey: ['matrix'] });
    const nextItem: Item = { ...item, ...flags };
    queryClient.setQueriesData<MatrixPayload>({ queryKey: ['matrix'] }, (cur) => {
      if (!cur) return cur;
      const strip = (list: Item[] | null) => (list ? list.filter((it) => it.id !== item.id) : list);
      const q1 = strip(cur.q1);
      const q2 = strip(cur.q2);
      const q3 = strip(cur.q3);
      const q4 = strip(cur.q4);
      const updated: MatrixPayload = { q1, q2, q3, q4 };
      updated[targetQuad] = [...(updated[targetQuad] ?? []), nextItem];
      return updated;
    });

    void api
      .patch(item.id, flags)
      .then((res) => {
        if (res?.item) {
          queryClient.setQueriesData<MatrixPayload>({ queryKey: ['matrix'] }, (cur) => {
            if (!cur) return cur;
            const replace = (list: Item[] | null) =>
              list ? list.map((it) => (it.id === item.id ? res.item : it)) : list;
            return { q1: replace(cur.q1), q2: replace(cur.q2), q3: replace(cur.q3), q4: replace(cur.q4) };
          });
        }
        void queryClient.invalidateQueries({ queryKey: ['today'], refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: ['inbox'], refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: ['calendar'], refetchType: 'none' });
        if (res?.undo) {
          const back = res.undo;
          toast(t('matrix.movedTo', { label: QUADRANT_META[targetQuad].label }), {
            action: {
              label: t('common.undo'),
              onClick: () => void undo(back, t('matrix.moveUndone')),
            },
          });
        } else {
          toast.success(t('matrix.movedTo', { label: QUADRANT_META[targetQuad].label }));
        }
      })
      .catch((err) => {
        for (const [k, data] of snapshot) {
          queryClient.setQueryData(k, data);
        }
        toast.error(formatUserError(err));
      });
  };

  const handleDragStart = (event: DragStartEvent) => {
    const item = event.active.data.current?.item as Item | undefined;
    setActiveItem(item ?? null);
  };

  const handleToggleItem = (item: Item, done: boolean) => {
    flipSnapshotRef.current = captureElementRects();
    actions(item, () => openItem(item.id)).onToggle(done);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveItem(null);
    const overId = event.over?.id ? String(event.over.id) : '';
    const item = event.active.data.current?.item as Item | undefined;
    if (!item || !QUADRANT_ORDER.includes(overId as QuadrantKey)) return;
    await moveItemToQuad(item, overId as QuadrantKey);
  };

  return (
    <div className="flex flex-col gap-5">
      {!embedded ? (
        <PageHeader
          title={t('nav.matrix')}
          icon={<LayoutGrid className="size-5" />}
          bordered={false}
          actions={
            <div className="flex w-full flex-wrap items-center justify-between gap-2 md:w-auto md:justify-end">
              <Select
                value={categoryId || '__all__'}
                onValueChange={(v) => setCategoryId(v === '__all__' ? '' : v)}
              >
                <SelectTrigger className="h-9 w-[122px] bg-[var(--surface)] text-[13px] md:h-8 md:w-[124px] md:text-[12.5px]">
                  <SelectValue placeholder={t('matrix.allCategories')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">{t('matrix.allCategories')}</SelectItem>
                  {(categories.data ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <SegmentedTabs
                ariaLabel={t('matrix.showDoneAria')}
                value={includeDone ? 'all' : 'open'}
                onChange={(v) => setIncludeDone(v === 'all')}
                options={[
                  { value: 'open', label: t('matrix.filterOpen') },
                  { value: 'all', label: t('matrix.filterAll') },
                ]}
              />
            </div>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Select
            value={categoryId || '__all__'}
            onValueChange={(v) => setCategoryId(v === '__all__' ? '' : v)}
          >
            <SelectTrigger className="h-8 w-[124px] bg-[var(--surface)] text-[12.5px]">
              <SelectValue placeholder={t('matrix.allCategories')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{t('matrix.allCategories')}</SelectItem>
              {(categories.data ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <SegmentedTabs
            ariaLabel={t('matrix.showDoneAria')}
            value={includeDone ? 'all' : 'open'}
            onChange={(v) => setIncludeDone(v === 'all')}
            options={[
              { value: 'open', label: t('matrix.filterOpen') },
              { value: 'all', label: t('matrix.filterAll') },
            ]}
          />
        </div>
      )}

      {matrix.isPending && !data ? (
        <div className="grid gap-4 md:grid-cols-2" role="status" aria-label={t('matrix.loadingAria')}>
          {QUADRANT_ORDER.map((q) => (
            <div key={q} className="matrix-quad min-h-[268px] space-y-3 p-5">
              <div className="flex items-center justify-between pb-1">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-3 w-[3px] rounded-full" />
                  <Skeleton className="h-4 w-24" />
                </div>
                <Skeleton className="size-7 rounded-full" />
              </div>
              <div className="space-y-2.5 pt-2">
                <div className="flex items-center gap-2 rounded-[10px] border border-[var(--line-2)] px-3 py-2.5">
                  <Skeleton className="size-4 rounded-[4px]" />
                  <Skeleton className="h-3.5 flex-1" />
                  <Skeleton className="h-3.5 w-10" />
                </div>
                <div className="flex items-center gap-2 rounded-[10px] border border-[var(--line-2)] px-3 py-2.5">
                  <Skeleton className="size-4 rounded-[4px]" />
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="ml-auto h-3.5 w-10" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : matrix.error && !data ? (
        <InlineAlert>{formatUserError(matrix.error)}</InlineAlert>
      ) : (
        <>
          <div className="md:hidden">
            {(() => {
              const totalCount = QUADRANT_ORDER.reduce((sum, q) => sum + buckets[q].length, 0);
              return (
                <>
                  <div
                    role="group"
                    aria-label={t('nav.matrix')}
                    className="grid grid-cols-2 gap-2"
                  >
                    {QUADRANT_ORDER.map((q) => {
                      const m = QUADRANT_META[q];
                      const count = buckets[q].length;
                      const selected = activeQuad === q;
                      const ratio = totalCount > 0 ? Math.round((count / totalCount) * 100) : 0;
                      return (
                        <button
                          key={q}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            if (activeQuad === q) return;
                            haptic('light');
                            setActiveQuad(q);
                          }}
                          className={cn(
                            'flex min-h-[68px] flex-col justify-between rounded-[12px] border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-[180ms] ease-[var(--ease-out)] active:scale-[0.98]',
                            selected
                              ? 'shadow-[var(--shadow-thumb)]'
                              : 'border-[var(--line)] bg-[var(--surface)] active:bg-[var(--surface-2)]',
                          )}
                          style={
                            selected
                              ? {
                                  backgroundColor: m.softVar,
                                  borderColor: `color-mix(in srgb, ${m.colorVar} 45%, transparent)`,
                                }
                              : undefined
                          }
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <QuadAccentBar colorVar={m.colorVar} />
                              <span
                                className="truncate text-[12.5px] font-semibold"
                                style={{ color: selected ? m.colorVar : 'var(--fg)' }}
                              >
                                {m.shortLabel}
                              </span>
                            </span>
                            <span
                              className="shrink-0 font-mono text-[17px] leading-none font-bold tabular-nums"
                              style={{ color: selected ? m.colorVar : 'var(--fg)' }}
                            >
                              {count}
                            </span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                            <div
                              className="h-full rounded-full transition-[width] duration-[260ms] ease-[var(--ease-out)]"
                              style={{
                                width: `${ratio}%`,
                                backgroundColor: m.colorVar,
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div key={activeQuad} className="panel-stage mt-3">
                    <QuadrantCell
                      quad={activeQuad}
                      items={buckets[activeQuad]}
                      todayKey={todayKey}
                      onAdd={handleAdd}
                      onOpen={openItem}
                      onToggle={handleToggleItem}
                      onMove={(item, target) => void moveItemToQuad(item, target)}
                      onContextMenu={(e, item) => {
                        e.preventDefault();
                        setCtxMenu({ item, x: e.clientX, y: e.clientY });
                      }}
                      onLongPress={(item) => setActionSheetItem(item)}
                      busyFor={(item) => Boolean(actions(item, () => openItem(item.id)).busy)}
                    />
                  </div>
                </>
              );
            })()}
          </div>

          <div className="hidden md:block">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={(e) => void handleDragEnd(e)}
            >
              <div
                key={`${includeDone}-${categoryId}`}
                className="matrix-grid panel-stage"
                style={{ '--matrix-chrome-h': embedded ? '176px' : '136px' } as React.CSSProperties}
              >
                {QUADRANT_ORDER.map((q, idx) => (
                  <QuadrantCell
                    key={q}
                    quad={q}
                    items={buckets[q]}
                    todayKey={todayKey}
                    onAdd={handleAdd}
                    onOpen={openItem}
                    onToggle={handleToggleItem}
                    onMove={(item, target) => void moveItemToQuad(item, target)}
                    onContextMenu={(e, item) => {
                      e.preventDefault();
                      setCtxMenu({ item, x: e.clientX, y: e.clientY });
                    }}
                    busyFor={(item) => Boolean(actions(item, () => openItem(item.id)).busy)}
                    className={cn(
                      'quad-enter',
                      idx === 1 && '[animation-delay:35ms]',
                      idx === 2 && '[animation-delay:70ms]',
                      idx === 3 && '[animation-delay:105ms]',
                    )}
                  />
                ))}
              </div>

              <DragOverlay>
                {activeItem ? (
                  <div className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1.5 text-[12.5px] font-medium shadow-[var(--shadow-popover)]">
                    {activeItem.title}
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          </div>
        </>
      )}
      {actionSheetItem && (
        <ItemActionSheet
          item={actionSheetItem}
          open
          openedByLongPress
          onOpenChange={(next) => {
            if (!next) setActionSheetItem(null);
          }}
          onDelete={(target) => {
            actions(target, () => openItem(target.id)).onDelete();
          }}
          onBeforeMutate={() => {
            flipSnapshotRef.current = captureElementRects();
          }}
        />
      )}
      {ctxMenu && (
        <ItemContextMenu
          state={ctxMenu}
          onClose={() => setCtxMenu(null)}
          onOpen={() => {
            openItem(ctxMenu.item.id);
          }}
          onDelete={() => {
            actions(ctxMenu.item, () => openItem(ctxMenu.item.id)).onDelete();
          }}
          onBeforeMutate={() => {
            flipSnapshotRef.current = captureElementRects();
          }}
        />
      )}
    </div>
  );
}
