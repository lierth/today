import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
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
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Flame,
  GripVertical,
  Inbox,
  Plus,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import type { CalendarDay, DayEvent, HabitLog, Item, Subscription } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { formatIntlDate } from '@/lib/date';
import { buildQuickCreateFields } from '@/lib/useParsedTitle';
import { isoDate, tomorrow } from '@/lib/schedule';
import { itemQuadrant, QUADRANT_META } from '@/lib/priority';
import {
  keys,
  useCalendar,
  useDays,
  useInbox,
  useItemActions,
  usePatchItem,
  useRefreshLists,
  useSubscriptions,
  useUndo,
} from '@/lib/queries';
import { formatSubAmount, SUB_CYCLE_SHORT_KEY } from '@/lib/subscriptions';
import { SubscriptionIcon } from '@/lib/subscriptionIcons';
import { useItemDialog } from '@/lib/itemDialog';
import { useIsXL } from '@/lib/useIsMobile';
import { ItemRow } from '@/components/ItemRow';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { Panel } from '@/components/ui/panel';
import { NextHolidayStrip } from '@/components/NextHolidayStrip';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton, TaskListSkeleton } from '@/components/ui/skeleton';
import { useI18n, type MessageKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const WEEKDAY_KEYS: readonly MessageKey[] = [
  'calendar.weekday.0',
  'calendar.weekday.1',
  'calendar.weekday.2',
  'calendar.weekday.3',
  'calendar.weekday.4',
  'calendar.weekday.5',
  'calendar.weekday.6',
];

function parseIso(key: string) {
  return new Date(`${key}T12:00:00`);
}

function startOfWeek(d: Date) {
  const copy = new Date(d);
  const diff = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - diff);
  return copy;
}

function addDays(d: Date, n: number) {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
}

function DraggableChip({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    data: { item },
  });
  const quad = itemQuadrant(item);
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex items-center gap-1 truncate rounded-[4px] px-1 py-0 text-[10.5px] leading-tight',
        item.status === 'done'
          ? 'text-[var(--muted)] line-through'
          : 'bg-[var(--surface-2)] text-[var(--fg-2)]',
        isDragging && 'opacity-35',
      )}
    >
      <button
        type="button"
        aria-label={t('calendar.dragRescheduleAria', { title: item.title })}
        className="grid min-h-6 min-w-6 shrink-0 touch-none cursor-grab place-items-center text-[var(--faint)] hover:text-[var(--fg-2)]"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-2.5" />
      </button>
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: QUADRANT_META[quad].colorVar }}
      />
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-1 truncate text-left hover:text-[var(--fg)]"
      >
        {item.status !== 'done' && (
          <span
            className="cb-badge shrink-0 px-0.5 text-[8.5px] leading-[12px]"
            style={{ color: QUADRANT_META[quad].colorVar }}
            aria-hidden
          >
            {QUADRANT_META[quad].code}
          </span>
        )}
        <span className="truncate">{item.title}</span>
      </button>
    </div>
  );
}

function DayCell({
  dateKey,
  dayMeta,
  list,
  dayCount,
  habitCount,
  subCount,
  inMonth,
  isToday,
  isSelected,
  isWeek,
  idx,
  totalCells,
  onSelect,
  onOpenItem,
}: {
  dateKey: string;
  dayMeta?: CalendarDay;
  list: Item[];
  dayCount: number;
  habitCount: number;
  subCount: number;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isWeek: boolean;
  idx: number;
  totalCells: number;
  onSelect: () => void;
  onOpenItem: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const { setNodeRef, isOver } = useDroppable({ id: dateKey });
  const d = parseIso(dateKey);

  const holidayKind = dayMeta?.holiday_kind;
  const subLabel =
    dayMeta?.festival ||
    dayMeta?.solar_term ||
    (locale === 'zh' ? dayMeta?.lunar_day || dayMeta?.lunar || '' : '');
  const subTone = dayMeta?.festival
    ? 'text-[var(--success)] font-medium'
    : dayMeta?.solar_term
      ? 'text-[var(--accent)] font-medium'
      : 'text-[var(--muted)]';
  const holidayText =
    holidayKind === 'off'
      ? t('calendar.holidayOff')
      : holidayKind === 'work'
        ? t('calendar.holidayWork')
        : '';

  return (
    <div
      ref={setNodeRef}
      role="gridcell"
      aria-selected={isSelected}
      className={cn(
        'flex flex-col items-center p-1 text-center transition-colors md:items-start md:p-1.5 md:text-left',
        isWeek ? 'min-h-[54px] md:min-h-[120px]' : 'min-h-[54px] md:min-h-[92px]',
        idx % 7 !== 6 && 'md:border-r md:border-[var(--line-2)]',
        idx < totalCells - 7 && 'md:border-b md:border-[var(--line-2)]',
        isOver
          ? 'bg-[var(--q2-soft)]'
          : isToday
            ? 'md:bg-[var(--accent-soft)]/50'
            : isSelected
              ? 'md:bg-[var(--accent-soft)]/35'
              : 'md:hover:bg-[var(--card-2)]',
        !inMonth && 'opacity-35 md:opacity-45',
      )}
    >
      <button
        type="button"
        aria-label={t('calendar.dayAria', { date: dateKey, count: list.length })}
        aria-pressed={isSelected}
        onClick={onSelect}
        className="relative flex h-full w-full flex-col items-center gap-0.5 rounded-[8px] py-0.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] md:flex-row md:items-start md:justify-between md:gap-1 md:rounded-[4px] md:py-0 md:text-left"
      >
        <span className="relative flex items-center gap-1">
          <span
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-full font-mono text-[13.5px] font-semibold tabular-nums transition-colors md:size-6 md:rounded-[4px] md:text-[12px]',
              isToday
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : isSelected
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent-line)]'
                  : 'text-[var(--fg)]',
            )}
          >
            {d.getDate()}
          </span>
          {holidayText && (
            <span
              className={cn(
                'hidden shrink-0 rounded-[3px] px-1 py-px text-[9.5px] font-semibold leading-tight md:inline-flex',
                holidayKind === 'off'
                  ? 'bg-[var(--success-soft)] text-[var(--success)]'
                  : 'bg-[var(--error-soft)] text-[var(--error)]',
              )}
            >
              {holidayText}
            </span>
          )}
        </span>
        {holidayText && (
          <span
            className={cn(
              'absolute -top-1 -right-1.5 z-10 rounded-[3px] px-[2.5px] py-px text-[8.5px] font-semibold leading-none ring-[1.5px] ring-[var(--surface)] md:hidden',
              holidayKind === 'off'
                ? 'bg-[color-mix(in_srgb,var(--success)_14%,var(--surface))] text-[var(--success)]'
                : 'bg-[color-mix(in_srgb,var(--error)_14%,var(--surface))] text-[var(--error)]',
            )}
          >
            {holidayText}
          </span>
        )}
        {subLabel && (
          <span className={cn('max-w-full truncate text-[9.5px] leading-tight md:text-[10px]', subTone)}>
            {subLabel}
          </span>
        )}
      </button>

      <div className="mt-1 hidden w-full space-y-0.5 md:block">
        {list.slice(0, isWeek ? 4 : 2).map((item) => (
          <DraggableChip key={item.id} item={item} onOpen={() => onOpenItem(item.id)} />
        ))}
        {list.length > (isWeek ? 4 : 2) && (
          <div className="px-1 text-[10px] tabular-nums text-[var(--muted)]">
            +{list.length - (isWeek ? 4 : 2)}
          </div>
        )}
        {(dayCount > 0 || habitCount > 0 || subCount > 0) && (
          <div className="flex items-center gap-1.5 px-1 pt-0.5 text-[10px] text-[var(--muted)]">
            {dayCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[var(--accent)]">
                <Sparkles className="size-2.5" />
                {dayCount}
              </span>
            )}
            {subCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[var(--warning)]">
                <CreditCard className="size-2.5" />
                {subCount}
              </span>
            )}
            {habitCount > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Flame className="size-2.5 text-[var(--accent)]" />
                {habitCount}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="mt-0.5 flex h-1.5 items-center justify-center gap-1 md:hidden" aria-hidden>
        {list.slice(0, 3).map((item) => {
          const q = itemQuadrant(item);
          return (
            <span
              key={item.id}
              data-quad={q}
              className="cb-dot size-1 rounded-full"
              style={{ backgroundColor: QUADRANT_META[q].colorVar }}
            />
          );
        })}
        {dayCount > 0 && <span className="size-1 rounded-full bg-[var(--accent)]" />}
        {subCount > 0 && <span className="size-1 rounded-full bg-[var(--warning)]" />}
        {habitCount > 0 && <span className="size-1 rounded-full bg-[var(--success)]" />}
      </div>
    </div>
  );
}

function BacklogDraggableCard({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `backlog:${item.id}`,
    data: { item },
  });
  const quad = itemQuadrant(item);
  return (
    <div
      ref={setNodeRef}
      style={
        transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined
      }
      className={cn(
        'flex items-center gap-1.5 rounded-[8px] border border-[var(--line)] bg-[var(--card-2)] px-2 py-1.5 transition-[border-color,background-color] hover:border-[var(--line-strong)] hover:bg-[var(--surface)]',
        isDragging && 'opacity-35',
      )}
    >
      <button
        type="button"
        aria-label={t('calendar.dragScheduleAria', { title: item.title })}
        className="grid min-h-6 min-w-6 shrink-0 touch-none cursor-grab place-items-center text-[var(--faint)] hover:text-[var(--fg-2)] active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3.5" />
      </button>
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: QUADRANT_META[quad].colorVar }}
      />
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 truncate text-left text-[12.5px] font-medium text-[var(--fg)]"
      >
        {item.title}
      </button>
    </div>
  );
}

export default function CalendarPage({
  embedded = false,
  initialDate,
}: {
  embedded?: boolean;
  initialDate?: string;
} = {}) {
  const todayKey = useMemo(() => isoDate(new Date()), []);
  const validInitial = initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : '';
  const { t, locale, intlLocale } = useI18n();
  const tomorrowKey = useMemo(() => tomorrow(todayKey), [todayKey]);
  const [view, setView] = useState<'month' | 'week'>(() => {
    try {
      return window.sessionStorage.getItem('today-calendar-view') === 'week' ? 'week' : 'month';
    } catch {
      return 'month';
    }
  });
  const [cursor, setCursor] = useState<string>(validInitial || todayKey);
  const [selected, setSelected] = useState<string>(validInitial || todayKey);
  const setCalendarView = (next: 'month' | 'week') => {
    setView(next);
    setCursor(selected);
    try {
      window.sessionStorage.setItem('today-calendar-view', next);
    } catch {
      // Ignore storage access errors.
    }
  };
  useEffect(() => {
    if (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) {
      setCursor(initialDate);
      setSelected(initialDate);
    }
  }, [initialDate]);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [activeItem, setActiveItem] = useState<Item | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const { openItem } = useItemDialog();
  const actions = useItemActions();
  const patchItem = usePatchItem();
  const refresh = useRefreshLists();
  const undo = useUndo();
  const inboxQuery = useInbox();
  const backlogItems = useMemo(
    () => (inboxQuery.data?.items ?? []).filter((it) => it.status === 'open'),
    [inboxQuery.data?.items],
  );
  const [backlogPref, setBacklogPref] = useState<boolean | null>(() => {
    try {
      const saved = window.localStorage.getItem('today-calendar-backlog');
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch {
      // Ignore storage access errors.
    }
    return null;
  });
  const isWideDefault = useIsXL();
  const backlogOpen = backlogPref !== null ? backlogPref : isWideDefault && backlogItems.length > 0;
  const toggleBacklog = () => {
    const next = !backlogOpen;
    setBacklogPref(next);
    try {
      window.localStorage.setItem('today-calendar-backlog', next ? '1' : '0');
    } catch {
      // Ignore storage access errors.
    }
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const { monthCells, monthStart, monthEnd, heading, activeWeekRowIdx } = useMemo(() => {
    const base = parseIso(cursor);
    const firstOfMonth = new Date(base.getFullYear(), base.getMonth(), 1, 12);
    const lastOfMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0, 12);
    const gridStart = startOfWeek(firstOfMonth);
    const totalCells = Math.max(
      35,
      Math.ceil(((lastOfMonth.getTime() - gridStart.getTime()) / 86400000 + 1) / 7) * 7,
    );
    const list: string[] = [];
    for (let i = 0; i < totalCells; i++) {
      list.push(isoDate(addDays(gridStart, i)));
    }
    const cursorIdx = list.indexOf(cursor);
    const activeWeekRowIdx = cursorIdx >= 0 ? Math.floor(cursorIdx / 7) : 0;

    let heading: string;
    if (view === 'week') {
      const week = Math.ceil((base.getDate() + 6 - ((base.getDay() + 6) % 7)) / 7);
      heading =
        locale === 'en'
          ? `${formatIntlDate(intlLocale, { year: 'numeric', month: 'short' }, base)} · W${week}`
          : t('calendar.weekHeading', {
              year: base.getFullYear(),
              month: base.getMonth() + 1,
              week,
            });
    } else {
      heading =
        locale === 'en'
          ? formatIntlDate(intlLocale, { year: 'numeric', month: 'long' }, base)
          : t('calendar.monthHeading', { year: base.getFullYear(), month: base.getMonth() + 1 });
    }
    return {
      monthCells: list,
      monthStart: list[0] ?? todayKey,
      monthEnd: list[list.length - 1] ?? todayKey,
      heading,
      activeWeekRowIdx,
    };
  }, [cursor, view, todayKey, locale, intlLocale, t]);

  const weekRows = useMemo(() => {
    const rows: string[][] = [];
    for (let i = 0; i < monthCells.length; i += 7) {
      rows.push(monthCells.slice(i, i + 7));
    }
    return rows;
  }, [monthCells]);

  const navigate = useNavigate();
  const calendar = useCalendar(monthStart, monthEnd);
  const daysQuery = useDays();
  const subsQuery = useSubscriptions();
  const cursorYear = parseIso(cursor).getFullYear();
  const timelineQuery = useQuery({
    queryKey: keys.habitTimeline(cursorYear, ''),
    queryFn: () =>
      api.habitTimeline
        ? api.habitTimeline({ year: cursorYear, limit: 500 })
        : Promise.resolve({ logs: [] }),
    staleTime: 60_000,
  });

  const { byDate, metaByDate } = useMemo(() => {
    const map = new Map<string, Item[]>();
    const meta = new Map<string, CalendarDay>();
    for (const day of calendar.data?.days ?? []) {
      map.set(day.date, day.items ?? []);
      meta.set(day.date, day);
    }
    return { byDate: map, metaByDate: meta };
  }, [calendar.data]);

  const dayEventsByDate = useMemo(() => {
    const map = new Map<string, DayEvent[]>();
    for (const ev of daysQuery.data?.events ?? []) {
      const key = ev.next_date || ev.target_date;
      if (!key) continue;
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [daysQuery.data]);

  const habitLogsByDate = useMemo(() => {
    const map = new Map<string, HabitLog[]>();
    for (const log of timelineQuery.data?.logs ?? []) {
      if (!log.date_local) continue;
      const list = map.get(log.date_local) ?? [];
      list.push(log);
      map.set(log.date_local, list);
    }
    return map;
  }, [timelineQuery.data]);

  const subsByDate = useMemo(() => {
    const map = new Map<string, Subscription[]>();
    for (const sub of subsQuery.data?.subscriptions ?? []) {
      if (sub.status !== 'active') continue;
      const key = sub.effective_date || sub.next_date;
      if (!key) continue;
      const list = map.get(key) ?? [];
      list.push(sub);
      map.set(key, list);
    }
    return map;
  }, [subsQuery.data]);

  const currentMonth = parseIso(cursor).getMonth();
  const selectedItems = byDate.get(selected) ?? [];
  const selectedDays = dayEventsByDate.get(selected) ?? [];
  const selectedSubs = subsByDate.get(selected) ?? [];
  const selectedLogs = habitLogsByDate.get(selected) ?? [];
  const selectedMeta = metaByDate.get(selected);
  const selectedLunar =
    locale === 'zh' ? selectedMeta?.lunar_label || selectedMeta?.lunar || '' : '';
  const selectedHolidayLabel = selectedMeta?.holiday_kind
    ? selectedMeta.holiday_name
      ? t('calendar.holidayDetail', {
          name: selectedMeta.holiday_name,
          kind:
            selectedMeta.holiday_kind === 'off'
              ? t('calendar.holidayOff')
              : t('calendar.holidayWork'),
        })
      : selectedMeta.holiday_kind === 'off'
        ? t('calendar.holidayOff')
        : t('calendar.holidayWork')
    : '';

  const shift = (dir: -1 | 1) => {
    const base = parseIso(cursor);
    if (view === 'week') {
      const nextKey = isoDate(addDays(base, dir * 7));
      setCursor(nextKey);
      setSelected(nextKey);
    } else {
      setCursor(isoDate(new Date(base.getFullYear(), base.getMonth() + dir, 1, 12)));
    }
  };

  const quickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = draft.trim();
    if (!raw || adding) return;
    setAdding(true);
    try {
      const fields = await buildQuickCreateFields(raw);
      await api.create({
        title: fields.title,
        date: selected,
        inbox: false,
        ...(fields.category_id ? { category_id: fields.category_id } : {}),
        ...(fields.priority !== undefined
          ? {
              priority: fields.priority,
              important: fields.important,
              urgent: fields.urgent,
            }
          : {}),
      });
      setDraft('');
      await refresh();
      toast.success(t('calendar.addedDate', { date: selected }));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setAdding(false);
    }
  };

  const reschedule = (item: Item, targetDate: string) => {
    if (!item.inbox && item.date_local === targetDate) return;
    const fromBacklog = Boolean(item.inbox || !item.date_local);
    patchItem.mutate(
      { id: item.id, patch: { date: targetDate, inbox: false } },
      {
        onSuccess: (res) => {
          const msg = fromBacklog
            ? t('calendar.scheduledTo', { date: targetDate })
            : t('calendar.rescheduledTo', { date: targetDate });
          if (res?.undo) {
            const back = res.undo;
            toast(msg, {
              action: {
                label: t('common.undo'),
                onClick: () => void undo(back, t('calendar.rescheduleUndone')),
              },
            });
          } else {
            toast.success(msg);
          }
        },
      },
    );
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveItem((event.active.data.current?.item as Item | undefined) ?? null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveItem(null);
    const overId = event.over?.id ? String(event.over.id) : '';
    const item = event.active.data.current?.item as Item | undefined;
    if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(overId)) return;
    void reschedule(item, overId);
  };

  return (
    <div className="flex flex-col gap-4">
      <header
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 pb-1',
          !embedded && 'md:gap-3 md:border-b md:border-[var(--line-strong)] md:pb-3',
        )}
      >
        <div className="flex items-center gap-1.5 md:gap-2">
          {!embedded && <CalendarDays className="hidden size-5 text-[var(--accent)] md:block" />}
          {embedded ? (
            <h2 className="text-[16px] font-bold tracking-[-0.02em] tabular-nums text-[var(--fg)]">
              {heading}
            </h2>
          ) : (
            <h1 className="text-[17px] font-bold tracking-[-0.02em] tabular-nums md:page-title">
              {heading}
            </h1>
          )}
        </div>

        <div className="flex items-center gap-1.5 md:gap-2">
          <div className="inline-flex items-center rounded-full border border-[var(--line)] bg-[var(--surface)] px-0.5 md:rounded-[6px] md:px-0">
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-8 rounded-full md:size-[26px] md:rounded-[5px]"
              aria-label={t('calendar.prevPeriod')}
              onClick={() => shift(-1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="px-2 text-[12px]"
              onClick={() => {
                setCursor(todayKey);
                setSelected(todayKey);
              }}
            >
              {t('common.today')}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-8 rounded-full md:size-[26px] md:rounded-[5px]"
              aria-label={t('calendar.nextPeriod')}
              onClick={() => shift(1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            variant={backlogOpen ? 'secondary' : 'outline'}
            onClick={toggleBacklog}
            className={cn(
              'hidden lg:inline-flex',
              backlogOpen && 'border-[var(--accent-line)] text-[var(--accent)]',
            )}
          >
            <Inbox className="size-3.5" />
            <span className="tabular-nums">
              {t('calendar.backlogCount', { count: backlogItems.length })}
            </span>
          </Button>
          <SegmentedTabs
            ariaLabel={t('calendar.viewAria')}
            value={view}
            onChange={setCalendarView}
            options={[
              { value: 'month', label: t('calendar.viewMonth') },
              { value: 'week', label: t('calendar.viewWeek') },
            ]}
          />
        </div>
      </header>

      <NextHolidayStrip holiday={calendar.data?.next_holiday} />

      {calendar.isPending && !calendar.data ? (
        <div
          className="overflow-hidden rounded-[10px] border border-[var(--line-strong)] bg-[var(--surface)]"
          role="status"
          aria-label={t('calendar.loadingAria')}
        >
          <div className="grid grid-cols-7 border-b border-[var(--line)] bg-[var(--surface-2)] py-2">
            {WEEKDAY_KEYS.map((key, idx) => (
              <div
                key={key}
                className={cn(
                  'text-center text-[11px] font-semibold',
                  idx >= 5 ? 'text-[var(--accent)]/80' : 'text-[var(--muted)]',
                )}
              >
                {t(key)}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: 35 }).map((_, i) => (
              <div
                key={i}
                className={cn(
                  'min-h-[68px] space-y-1.5 p-2 md:min-h-[92px]',
                  i % 7 !== 6 && 'border-r border-[var(--line-2)]',
                  i < 28 && 'border-b border-[var(--line-2)]',
                )}
              >
                <div className="flex items-center justify-between">
                  <Skeleton className="size-6 rounded-[4px]" />
                  <Skeleton className="hidden h-2.5 w-7 md:block" />
                </div>
                {i % 3 === 0 && <Skeleton className="hidden h-3.5 w-full rounded-[3px] md:block" />}
                {i % 5 === 0 && <Skeleton className="hidden h-3.5 w-3/4 rounded-[3px] md:block" />}
              </div>
            ))}
          </div>
        </div>
      ) : calendar.error && !calendar.data ? (
        <InlineAlert>{formatUserError(calendar.error)}</InlineAlert>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex items-start gap-4">
          <div
            role="grid"
            aria-label={t('calendar.gridAria', { heading })}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t && e.touches.length === 1)
                swipeStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchEnd={(e) => {
              const startPt = swipeStartRef.current;
              swipeStartRef.current = null;
              const t = e.changedTouches[0];
              if (!startPt || !t) return;
              const dx = t.clientX - startPt.x;
              const dy = t.clientY - startPt.y;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                shift(dx < 0 ? 1 : -1);
              } else if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx) * 1.2) {
                if (dy < 0 && view === 'month') setCalendarView('week');
                else if (dy > 0 && view === 'week') setCalendarView('month');
              }
            }}
            className="min-w-0 flex-1 overflow-hidden rounded-[var(--radius-surface)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-card)] md:border md:border-[var(--line-strong)] md:p-0 md:shadow-none"
          >
            <div
              role="row"
              className="grid grid-cols-7 pb-1 md:border-b md:border-[var(--line)] md:bg-[var(--surface-2)] md:pb-0"
            >
              {WEEKDAY_KEYS.map((key, idx) => (
                <div
                  key={key}
                  role="columnheader"
                  className={cn(
                    'py-1.5 text-center text-[11px] font-semibold',
                    idx >= 5 ? 'text-[var(--accent)]/80' : 'text-[var(--muted)]',
                  )}
                >
                  {t(key)}
                </div>
              ))}
            </div>
            <div role="rowgroup">
              {weekRows.map((rowCells, rowIdx) => {
                const isRowVisible = view === 'month' || rowIdx === activeWeekRowIdx;
                const rowStartKey = rowCells[0] ?? String(rowIdx);
                return (
                  <div
                    key={rowStartKey}
                    aria-hidden={!isRowVisible || undefined}
                    className={cn(
                      'grid transition-[grid-template-rows,opacity,visibility] duration-[240ms] ease-[var(--ease-out)] motion-reduce:transition-none',
                      isRowVisible
                        ? 'grid-rows-[1fr] opacity-100 visible'
                        : 'grid-rows-[0fr] opacity-0 invisible pointer-events-none',
                    )}
                  >
                    <div className="overflow-hidden">
                      <div role="row" className="grid grid-cols-7">
                        {rowCells.map((key, colIdx) => {
                          const idx = rowIdx * 7 + colIdx;
                          return (
                            <DayCell
                              key={key}
                              dateKey={key}
                              dayMeta={metaByDate.get(key)}
                              list={byDate.get(key) ?? []}
                              dayCount={dayEventsByDate.get(key)?.length ?? 0}
                              habitCount={habitLogsByDate.get(key)?.length ?? 0}
                              subCount={subsByDate.get(key)?.length ?? 0}
                              inMonth={view === 'week' || parseIso(key).getMonth() === currentMonth}
                              isToday={key === todayKey}
                              isSelected={key === selected}
                              isWeek={view === 'week'}
                              idx={idx}
                              totalCells={monthCells.length}
                              onSelect={() => {
                                setSelected(key);
                                if (view === 'week' || parseIso(key).getMonth() !== currentMonth) {
                                  setCursor(key);
                                }
                              }}
                              onOpenItem={openItem}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              aria-expanded={view === 'month'}
              aria-label={view === 'month' ? t('calendar.collapseAria') : t('calendar.expandAria')}
              onClick={() => setCalendarView(view === 'month' ? 'week' : 'month')}
              className="mt-1 flex h-6 w-full items-center justify-center rounded-b-[10px] transition-colors active:bg-[var(--surface-2)] md:hidden"
            >
              <span className="h-[3.5px] w-9 rounded-full bg-[var(--line-strong)]" aria-hidden="true" />
            </button>
          </div>

          {backlogOpen && (
            <aside
              aria-label={t('calendar.backlogSidebarAria')}
              className="hidden w-[228px] shrink-0 flex-col overflow-hidden rounded-[10px] border border-[var(--line-strong)] bg-[var(--surface)] lg:flex"
            >
              <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface-2)] px-3 py-2">
                <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fg)]">
                  <Inbox className="size-3.5 text-[var(--accent)]" />
                  {t('calendar.backlogTitle')}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                  {backlogItems.length}
                </span>
              </div>
              <div className="max-h-[460px] space-y-1.5 overflow-y-auto p-2">
                {backlogItems.length === 0 ? (
                  <p className="py-6 text-center text-[12px] text-[var(--muted)]">
                    {t('calendar.backlogEmpty')}
                  </p>
                ) : (
                  backlogItems.map((item) => (
                    <BacklogDraggableCard
                      key={item.id}
                      item={item}
                      onOpen={() => openItem(item.id)}
                    />
                  ))
                )}
              </div>
            </aside>
          )}
          </div>

          <DragOverlay>
            {activeItem ? (
              <div className="scale-[1.03] rounded-[6px] border border-[var(--accent-line)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium shadow-[var(--shadow-popover)]">
                {activeItem.title}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-semibold tabular-nums text-[var(--fg)]">
            <span>{selected}</span>
            {selectedLunar && (
              <span className="text-[12px] font-normal text-[var(--muted)]">{selectedLunar}</span>
            )}
            {selectedMeta?.solar_term && (
              <span className="rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                {selectedMeta.solar_term}
              </span>
            )}
            {selectedHolidayLabel && (
              <span
                className={cn(
                  'rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium',
                  selectedMeta?.holiday_kind === 'off'
                    ? 'bg-[var(--success-soft)] text-[var(--success)]'
                    : 'bg-[var(--error-soft)] text-[var(--error)]',
                )}
              >
                {selectedHolidayLabel}
              </span>
            )}
            {selected === todayKey && (
              <span className="rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                {t('common.today')}
              </span>
            )}
          </h2>
          <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--muted)]">
            {t('common.itemsCount', { count: selectedItems.length })}
          </span>
        </div>

        <form onSubmit={quickAdd} className="flex items-center gap-2">
          <Input
            aria-label={t('calendar.addForDayAria', { date: selected })}
            placeholder={t('calendar.addForDayPlaceholder', { date: selected })}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-9 flex-1 bg-[var(--surface)]"
          />
          <Button type="submit" disabled={!draft.trim() || adding} size="sm" className="h-9">
            <Plus className="size-3.5" />
            {t('common.add')}
          </Button>
        </form>

        <div className="space-y-2.5">
          {selectedDays.length > 0 && (
            <Panel className="divide-y divide-[var(--line-2)]">
              {selectedDays.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => navigate('/days')}
                  className="flex min-h-10 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors hover:bg-[var(--card-2)] active:bg-[var(--surface-2)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Sparkles className="size-3.5 shrink-0 text-[var(--accent)]" />
                    <span className="truncate font-medium text-[var(--fg)]">{ev.title}</span>
                  </span>
                  <span className="shrink-0 text-[11.5px] text-[var(--muted)]">
                    {ev.kind === 'countdown'
                      ? t('calendar.kindCountdown')
                      : ev.kind === 'countup'
                        ? t('calendar.kindCountup')
                        : t('calendar.kindDay')}
                  </span>
                </button>
              ))}
            </Panel>
          )}
          {selectedSubs.length > 0 && (
            <Panel className="divide-y divide-[var(--line-2)]">
              {selectedSubs.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => navigate('/subscriptions')}
                  className="flex min-h-10 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors hover:bg-[var(--card-2)] active:bg-[var(--surface-2)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="grid size-5 shrink-0 place-items-center rounded-[6px] border border-[var(--line-2)] bg-[var(--surface-2)] text-[var(--fg)]"
                    >
                      <SubscriptionIcon sub={sub} className="size-[13px]" />
                    </span>
                    <span className="truncate font-medium text-[var(--fg)]">{sub.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--muted)]">
                    {formatSubAmount(sub.amount_cents, sub.currency)}/{t(SUB_CYCLE_SHORT_KEY[sub.cycle])}
                  </span>
                </button>
              ))}
            </Panel>
          )}
          {selectedLogs.length > 0 && (
            <Panel className="divide-y divide-[var(--line-2)]">
              {selectedLogs.map((log) => (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => navigate('/habits')}
                  className="flex min-h-10 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors hover:bg-[var(--card-2)] active:bg-[var(--surface-2)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Flame className="size-3.5 shrink-0 text-[var(--accent)]" />
                    <span className="truncate font-medium text-[var(--fg)]">
                      {log.habit_name || t('calendar.habitLogFallback')}
                      {log.subproject_name && log.subproject_name !== log.habit_name
                        ? ` · ${log.subproject_name}`
                        : ''}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--muted)]">
                    {log.subproject_kind === 'timed' && log.duration_sec > 0
                      ? t('calendar.durationMinutes', {
                          minutes: Math.max(1, Math.round(log.duration_sec / 60)),
                        })
                      : `+${log.value}${log.subproject_unit || ''}`}
                  </span>
                </button>
              ))}
            </Panel>
          )}
          {calendar.isPending && !calendar.data ? (
            <TaskListSkeleton rows={3} />
          ) : selectedItems.length === 0 ? (
            selectedDays.length === 0 &&
            selectedLogs.length === 0 && (
              <Panel className="px-4 py-8 text-center text-[12.5px] text-[var(--muted)]">
                {t('calendar.dayEmpty')}
              </Panel>
            )
          ) : (
            <Panel className="overflow-hidden">
              {selectedItems.map((item) => (
                <div key={item.id} className="border-t border-[var(--line-2)] first:border-t-0">
                  <ItemRow {...actions(item, () => openItem(item.id), tomorrowKey)} />
                </div>
              ))}
            </Panel>
          )}
        </div>
      </section>
    </div>
  );
}
