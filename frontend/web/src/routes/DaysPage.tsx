import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, Pin, Plus, Repeat, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { DayEvent, DayKind, DayRepeat, DaysPayload } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useI18n, type TranslateFn } from '@/lib/i18n';
import { keys } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { DAY_ICONS, getLucideIcon } from '@/lib/icons';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { useConfirm } from '@/components/Confirm';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { DaysTimeline } from '@/components/DaysTimeline';
import { Toggle } from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { InlineQuickForm } from '@/components/ui/inline-quick-form';
import { Input } from '@/components/ui/input';
import { DatePicker } from '@/components/ui/date-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { TaskListSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const REPEAT_KEYS: Record<DayRepeat, 'days.repeatNone' | 'days.repeatWeekly' | 'days.repeatMonthly' | 'days.repeatYearly'> = {
  none: 'days.repeatNone',
  weekly: 'days.repeatWeekly',
  monthly: 'days.repeatMonthly',
  yearly: 'days.repeatYearly',
};

const REMIND_VALUES = ['-1', '0', '1', '3', '7'] as const;

function formatYearMonthSpan(days: number, t: TranslateFn): string {
  if (days < 30) return '';
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  if (years > 0 && months > 0) return t('days.ymBoth', { years, months });
  if (years > 0) return t('days.ymYears', { years });
  return t('days.ymMonths', { months });
}

interface DayFormState {
  id?: string;
  title: string;
  kind: DayKind;
  target_date: string;
  repeat_rule: DayRepeat;
  icon: string;
  pinned: boolean;
  remind_days_before: number;
  notes: string;
}

function emptyForm(kind: DayKind, todayKey: string): DayFormState {
  return {
    title: '',
    kind,
    target_date: kind === 'bucket' ? '' : todayKey,
    repeat_rule: 'none',
    icon: kind === 'bucket' ? 'sparkles' : kind === 'countup' ? 'heart' : 'calendar',
    pinned: false,
    remind_days_before: kind === 'countdown' ? 0 : -1,
    notes: '',
  };
}

type DaysViewTab = 'timeline' | DayKind;

const DAYS_TAB_STORAGE_KEY = 'today-days-tab';
const VALID_DAYS_TABS = new Set<DaysViewTab>(['timeline', 'countdown', 'countup', 'bucket']);

function readSavedDaysTab(): DaysViewTab {
  try {
    const raw = window.sessionStorage.getItem(DAYS_TAB_STORAGE_KEY);
    if (raw && VALID_DAYS_TABS.has(raw as DaysViewTab)) return raw as DaysViewTab;
  } catch {
    // Ignore storage access errors.
  }
  return 'countdown';
}

export function DaysPage() {
  const { t, intlLocale } = useI18n();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const confirm = useConfirm();
  const [tab, setTabState] = useState<DaysViewTab>(readSavedDaysTab);
  const setTab = (next: DaysViewTab) => {
    setTabState(next);
    try {
      window.sessionStorage.setItem(DAYS_TAB_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
  };
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<DayFormState>(() => emptyForm('countdown', isoDate(new Date())));
  const [saving, setSaving] = useState(false);
  const [quickWish, setQuickWish] = useState('');
  const [wishBusy, setWishBusy] = useState(false);
  const quickWishInputRef = useRef<HTMLInputElement | null>(null);

  const daysQuery = useQuery({
    queryKey: keys.days,
    queryFn: api.days,
  });

  const todayKey = daysQuery.data?.today ?? isoDate(new Date());
  const events = daysQuery.data?.events ?? [];

  const filtered = useMemo(() => events.filter((e) => e.kind === tab), [events, tab]);
  const openWishes = useMemo(() => filtered.filter((e) => !e.done), [filtered]);
  const doneWishes = useMemo(() => filtered.filter((e) => e.done), [filtered]);

  const counts = useMemo(
    () => ({
      countdown: events.filter((e) => e.kind === 'countdown').length,
      countup: events.filter((e) => e.kind === 'countup').length,
      bucket: events.filter((e) => e.kind === 'bucket' && !e.done).length,
    }),
    [events],
  );

  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.days });

  const openCreate = (kind: DayKind = tab === 'timeline' ? 'countdown' : tab, dateOverride?: string) => {
    setForm(emptyForm(kind, dateOverride ?? todayKey));
    setEditorOpen(true);
  };

  const openEdit = (ev: DayEvent) => {
    setForm({
      id: ev.id,
      title: ev.title,
      kind: ev.kind,
      target_date: ev.target_date,
      repeat_rule: ev.repeat_rule,
      icon: ev.icon || 'calendar',
      pinned: ev.pinned,
      remind_days_before: ev.remind_days_before,
      notes: ev.notes || '',
    });
    setEditorOpen(true);
  };

  const closeEditor = () => {
    if (saving) return;
    setEditorOpen(false);
  };
  const { dismiss } = useModalHistory(editorOpen, closeEditor, 'day-editor');

  const saveForm = async () => {
    const title = form.title.trim();
    if (!title) {
      toast.error(t('days.nameRequired'));
      return;
    }
    if (form.kind !== 'bucket' && !form.target_date) {
      toast.error(t('days.dateRequired'));
      return;
    }
    setSaving(true);
    try {
      if (form.id) {
        await api.updateDayEvent(form.id, {
          title,
          kind: form.kind,
          target_date: form.target_date,
          repeat_rule: form.kind === 'countdown' ? form.repeat_rule : 'none',
          icon: form.icon,
          pinned: form.pinned,
          remind_days_before: form.kind === 'countdown' ? form.remind_days_before : -1,
          notes: form.notes.trim(),
        });
        toast.success(t('common.updated'));
      } else {
        await api.createDayEvent({
          title,
          kind: form.kind,
          target_date: form.target_date,
          repeat_rule: form.kind === 'countdown' ? form.repeat_rule : 'none',
          icon: form.icon,
          pinned: form.pinned,
          remind_days_before: form.kind === 'countdown' ? form.remind_days_before : -1,
          notes: form.notes.trim(),
        });
        toast.success(t('common.added'));
      }
      await invalidate();
      setEditorOpen(false);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setSaving(false);
    }
  };

  const removeEvent = async (ev: Pick<DayEvent, 'id' | 'title'>) => {
    const ok = await confirm(t('days.deleteTitle', { title: ev.title }), t('days.deleteDesc'), true);
    if (!ok) return;
    try {
      await api.deleteDayEvent(ev.id);
      await invalidate();
      setEditorOpen(false);
      toast.success(t('common.deleted'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const togglePin = (ev: DayEvent) => {
    const prev = queryClient.getQueryData<DaysPayload>(keys.days);
    queryClient.setQueryData<DaysPayload>(keys.days, (cur) =>
      cur
        ? { ...cur, events: cur.events.map((e) => (e.id === ev.id ? { ...e, pinned: !ev.pinned } : e)) }
        : cur,
    );
    void api
      .updateDayEvent(ev.id, { pinned: !ev.pinned })
      .then(() => {
        void invalidate();
      })
      .catch((err) => {
        if (prev !== undefined) queryClient.setQueryData(keys.days, prev);
        toast.error(formatUserError(err));
      });
  };

  const toggleWishDone = (ev: DayEvent) => {
    const prev = queryClient.getQueryData<DaysPayload>(keys.days);
    queryClient.setQueryData<DaysPayload>(keys.days, (cur) =>
      cur
        ? { ...cur, events: cur.events.map((e) => (e.id === ev.id ? { ...e, done: !ev.done } : e)) }
        : cur,
    );
    void api
      .updateDayEvent(ev.id, { done: !ev.done })
      .then(() => {
        void invalidate();
      })
      .catch((err) => {
        if (prev !== undefined) queryClient.setQueryData(keys.days, prev);
        toast.error(formatUserError(err));
      });
  };

  const addQuickWish = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickWish.trim();
    if (!title || wishBusy) return;
    setWishBusy(true);
    const prev = queryClient.getQueryData<DaysPayload>(keys.days);
    const tempId = `temp-day-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const tempEvent: DayEvent = {
      id: tempId,
      title,
      kind: 'bucket',
      target_date: '',
      icon: 'sparkles',
      color: '',
      notes: '',
      pinned: false,
      repeat_rule: 'none',
      remind_days_before: -1,
      done: false,
      sort_order: 0,
      days_delta: 0,
      next_date: '',
      created_at: nowIso,
      updated_at: nowIso,
    };
    queryClient.setQueryData<DaysPayload>(keys.days, (cur) =>
      cur ? { ...cur, events: [tempEvent, ...cur.events] } : cur,
    );
    setQuickWish('');
    void api
      .createDayEvent({ title, kind: 'bucket', icon: 'sparkles' })
      .then(() => {
        void invalidate();
      })
      .catch((err) => {
        if (prev !== undefined) queryClient.setQueryData(keys.days, prev);
        setQuickWish(title);
        toast.error(formatUserError(err));
      })
      .finally(() => {
        setWishBusy(false);
      });
  };

  const remindOptions = useMemo(
    () =>
      REMIND_VALUES.map((value) => ({
        value,
        label:
          value === '-1'
            ? t('days.remindOff')
            : value === '0'
              ? t('days.remindSameDay')
              : t('days.remindBefore', { days: value }),
      })),
    [t],
  );

  const editorBody = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto px-4 pt-2 pb-4">
        <SegmentedTabs
          ariaLabel={t('days.kindAria')}
          value={form.kind}
          onChange={(k) =>
            setForm((f) => ({
              ...f,
              kind: k,
              target_date: k === 'bucket' ? '' : f.target_date || todayKey,
              repeat_rule: k === 'countdown' ? f.repeat_rule : 'none',
            }))
          }
          fullWidth
          options={[
            { value: 'countdown', label: t('days.kindCountdown') },
            { value: 'countup', label: t('days.kindCountup') },
            { value: 'bucket', label: t('days.kindBucket') },
          ]}
        />

        <Input
          aria-label={t('days.nameAria')}
          placeholder={form.kind === 'bucket' ? t('days.wishPlaceholder') : t('days.eventPlaceholder')}
          value={form.title}
          onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          maxLength={120}
        />

        {form.kind !== 'bucket' && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--muted)]">
                {form.kind === 'countup' ? t('days.startDate') : t('days.targetDate')}
              </span>
              <DatePicker
                ariaLabel={t('common.selectDate')}
                value={form.target_date}
                onChange={(next) => setForm((f) => ({ ...f, target_date: next }))}
              />
            </div>

            {form.kind === 'countdown' && (
              <div className="min-w-0 space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--muted)]">{t('days.repeat')}</span>
                <Select
                  value={form.repeat_rule}
                  onValueChange={(v) => setForm((f) => ({ ...f, repeat_rule: v as DayRepeat }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(REPEAT_KEYS) as DayRepeat[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {t(REPEAT_KEYS[k])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}

        {form.kind === 'countdown' && (
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--fg)]">
              <Bell className="size-3.5 text-[var(--muted)]" />
              {t('days.pushReminder')}
            </span>
            <Select
              value={String(form.remind_days_before)}
              onValueChange={(v) => setForm((f) => ({ ...f, remind_days_before: Number(v) }))}
            >
              <SelectTrigger className="h-8 text-[12.5px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {remindOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 py-1">
          <Toggle
            label={t('days.pinToToday')}
            checked={form.pinned}
            onChange={(v) => setForm((f) => ({ ...f, pinned: v }))}
          />
        </div>

        <div className="space-y-1.5">
          <span className="text-[11.5px] font-medium text-[var(--muted)]">{t('common.icon')}</span>
          <div className="grid grid-cols-8 gap-1.5">
            {DAY_ICONS.map(({ id, label, icon: Icon }) => {
              const active = form.icon === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={label}
                  onClick={() => setForm((f) => ({ ...f, icon: id }))}
                  className={cn(
                    'grid aspect-square place-items-center rounded-[9px] border transition-colors',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)] hover:border-[var(--line-strong)]',
                  )}
                >
                  <Icon className="size-4" />
                </button>
              );
            })}
          </div>
        </div>

        <textarea
          aria-label={t('common.note')}
          placeholder={t('common.optionalNote')}
          rows={2}
          value={form.notes}
          onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          className="notes"
        />
      </div>

      <div
        className={cn(
          'flex shrink-0 items-center gap-2 border-t border-[var(--line-2)] bg-[var(--surface)] px-4 pt-3',
          isMobile ? 'pb-[calc(var(--safe-bottom)+10px)] md:pb-4' : 'pb-3',
        )}
      >
        {form.id && (
          <Button
            type="button"
            variant="destructiveOutline"
            size="icon"
            aria-label={t('common.delete')}
            onClick={() => void removeEvent({ id: form.id!, title: form.title || t('days.fallbackEvent') })}
          >
            <Trash2 className="size-4" />
          </Button>
        )}
        <Button type="button" variant="secondary" className="flex-1" disabled={saving} onClick={closeEditor}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          className="flex-[1.5]"
          disabled={saving || !form.title.trim()}
          onClick={() => void saveForm()}
        >
          {saving ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title={t('nav.days')}
        icon={<Sparkles className="size-5" />}
        actions={
          <>
            <SegmentedTabs<DaysViewTab>
              ariaLabel={t('days.viewAria')}
              value={tab}
              onChange={setTab}
              fullWidth
              className="flex-1 md:flex-initial"
              options={[
                { value: 'timeline', label: t('days.tabTimeline') },
                {
                  value: 'countdown',
                  label: `${t('days.tabCountdown')}${counts.countdown ? ` ${counts.countdown}` : ''}`,
                },
                {
                  value: 'countup',
                  label: `${t('days.tabCountup')}${counts.countup ? ` ${counts.countup}` : ''}`,
                },
                {
                  value: 'bucket',
                  label: `${t('days.tabBucket')}${counts.bucket ? ` ${counts.bucket}` : ''}`,
                },
              ]}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => openCreate(tab === 'timeline' ? 'countdown' : tab)}
              className="shrink-0"
            >
              <Plus className="size-4" />
              {t('days.new')}
            </Button>
          </>
        }
      />

      {tab === 'bucket' && (
        <InlineQuickForm
          inputRef={quickWishInputRef}
          value={quickWish}
          onChange={setQuickWish}
          onSubmit={addQuickWish}
          ariaLabel={t('days.addBucketAria')}
          placeholder={t('days.wishPlaceholder')}
          submitLabel={t('days.addBucketSubmit')}
          busy={wishBusy}
        />
      )}

      {daysQuery.isPending && !daysQuery.data ? (
        <TaskListSkeleton rows={4} />
      ) : daysQuery.error && !daysQuery.data ? (
        <InlineAlert>{formatUserError(daysQuery.error)}</InlineAlert>
      ) : tab === 'timeline' ? (
        <DaysTimeline
          todayKey={todayKey}
          personalEvents={events}
          onEditEvent={openEdit}
          onCreateOnDate={(date) => openCreate('countdown', date)}
        />
      ) : tab === 'bucket' ? (
        filtered.length === 0 ? (
          <EmptyState
            tone="accent"
            icon={<Sparkles className="size-5" />}
            title={t('days.bucketEmptyTitle')}
            description={t('days.bucketEmptyDesc')}
            action={
              <Button type="button" size="sm" onClick={() => quickWishInputRef.current?.focus()}>
                <Plus className="size-3.5" />
                {t('days.writeWish')}
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {openWishes.length > 0 && (
              <Panel className="divide-y divide-[var(--line-2)] overflow-hidden">
                {openWishes.map((ev) => {
                  const Icon = getLucideIcon(ev.icon);
                  return (
                    <div
                      key={ev.id}
                      className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-[var(--surface-2)]"
                    >
                      <button
                        type="button"
                        aria-label={t('days.completeAria', { title: ev.title })}
                        onClick={() => void toggleWishDone(ev)}
                        className="relative grid size-5 shrink-0 place-items-center rounded-[6px] border border-[var(--line-strong)] bg-[var(--surface)] transition-colors after:absolute after:-inset-2.5 hover:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => openEdit(ev)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <Icon className="size-4 shrink-0 text-[var(--muted)]" />
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 text-[14px] leading-snug font-medium text-[var(--fg)]">
                            {ev.title}
                          </div>
                          {ev.notes && (
                            <div className="truncate text-[12px] text-[var(--muted)]">{ev.notes}</div>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={ev.pinned ? t('common.unpin') : t('common.pin')}
                        onClick={() => void togglePin(ev)}
                        className={cn(
                          'relative grid size-8 shrink-0 place-items-center rounded-[8px] transition-colors after:absolute after:-inset-1.5',
                          ev.pinned
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--faint)] hover:text-[var(--muted)]',
                        )}
                      >
                        <Pin className="size-3.5" />
                      </button>
                    </div>
                  );
                })}
              </Panel>
            )}

            {doneWishes.length > 0 && (
              <div className="space-y-1.5">
                <div className="section-title px-1">{t('days.doneWishes', { count: doneWishes.length })}</div>
                <Panel className="divide-y divide-[var(--line-2)] overflow-hidden">
                  {doneWishes.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center gap-3 px-3.5 py-2.5 opacity-75 transition-colors hover:bg-[var(--surface-2)]"
                    >
                      <button
                        type="button"
                        aria-label={t('days.undoCompleteAria', { title: ev.title })}
                        onClick={() => void toggleWishDone(ev)}
                        className="relative grid size-5 shrink-0 place-items-center rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)] after:absolute after:-inset-2.5"
                      >
                        <Check className="size-3.5 stroke-[2.6]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(ev)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-[13.5px] text-[var(--muted)] line-through">
                          {ev.title}
                        </div>
                      </button>
                      {ev.done_at && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                          {ev.done_at.slice(0, 10)}
                        </span>
                      )}
                    </div>
                  ))}
                </Panel>
              </div>
            )}
          </div>
        )
      ) : filtered.length === 0 ? (
        <EmptyState
          tone="accent"
          icon={<Sparkles className="size-5" />}
          title={tab === 'countdown' ? t('days.countdownEmptyTitle') : t('days.countupEmptyTitle')}
          description={tab === 'countdown' ? t('days.countdownEmptyDesc') : t('days.countupEmptyDesc')}
          action={
            <Button type="button" size="sm" onClick={() => openCreate(tab)}>
              <Plus className="size-3.5" />
              {tab === 'countdown' ? t('days.addCountdown') : t('days.addCountup')}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {filtered.map((ev) => {
            const Icon = getLucideIcon(ev.icon);
            const isToday = ev.kind === 'countdown' && ev.days_delta === 0;
            const isSoon = ev.kind === 'countdown' && ev.days_delta > 0 && ev.days_delta <= 7;
            const isPastCountdown = ev.kind === 'countdown' && ev.days_delta < 0;
            const span =
              ev.kind === 'countup' && ev.days_delta >= 30 ? formatYearMonthSpan(ev.days_delta, t) : '';
            return (
              <div
                key={ev.id}
                onClick={() => openEdit(ev)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openEdit(ev);
                  }
                }}
                className={cn(
                  'group relative flex cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-[14px] border p-4 transition-[border-color,background-color,transform] duration-[var(--dur-fast)] active:scale-[0.99]',
                  isToday
                    ? 'border-[var(--error)]/30 bg-[var(--error-soft)]'
                    : isSoon
                      ? 'border-[var(--warning)]/30 bg-[var(--warning-soft)]/50'
                      : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--line-strong)]',
                )}
              >
                {isToday && (
                  <span className="absolute inset-y-0 left-0 w-1 bg-[var(--error)]" aria-hidden />
                )}
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className={cn(
                      'grid size-10 shrink-0 place-items-center rounded-[11px] border border-transparent',
                      isToday
                        ? 'bg-[var(--error)] text-[var(--accent-fg)]'
                        : isSoon
                          ? 'bg-[var(--warning-soft)] text-[var(--warning)]'
                          : ev.kind === 'countup'
                            ? 'bg-[var(--success-soft)] text-[var(--success)]'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]',
                    )}
                  >
                    <Icon className="size-[18px]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[15px] font-semibold text-[var(--fg)]">
                        {ev.title}
                      </span>
                      {ev.pinned && <Pin className="size-3 shrink-0 text-[var(--accent)]" />}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                      <span className="font-mono tabular-nums">{ev.next_date || ev.target_date}</span>
                      {ev.repeat_rule !== 'none' && (
                        <span className="inline-flex items-center gap-0.5">
                          <Repeat className="size-3" />
                          {t(REPEAT_KEYS[ev.repeat_rule])}
                        </span>
                      )}
                      {span && <span>· {span}</span>}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  {isToday ? (
                    <div className="rounded-full bg-[var(--error-soft)] px-2.5 py-1 text-[13px] font-bold tracking-[-0.01em] text-[var(--error)]">
                      {t('days.isToday')}
                    </div>
                  ) : ev.kind === 'countdown' ? (
                    <>
                      <div className="text-[10.5px] text-[var(--muted)]">
                        {isPastCountdown ? t('days.pastLabel') : t('days.leftLabel')}
                      </div>
                      <div className="flex items-baseline justify-end gap-0.5">
                        <span
                          className={cn(
                            'font-mono text-[26px] leading-none font-bold tracking-[-0.03em] tabular-nums',
                            isSoon ? 'text-[var(--warning)]' : 'text-[var(--accent)]',
                          )}
                        >
                          {Math.abs(ev.days_delta).toLocaleString(intlLocale)}
                        </span>
                        <span className="text-[11.5px] text-[var(--muted)]">{t('common.dayUnit')}</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-[10.5px] text-[var(--muted)]">
                        {ev.days_delta < 0 ? t('days.leftLabel') : t('days.elapsedLabel')}
                      </div>
                      <div className="flex items-baseline justify-end gap-0.5">
                        <span className="font-mono text-[26px] leading-none font-bold tracking-[-0.03em] text-[var(--success)] tabular-nums">
                          {Math.abs(ev.days_delta).toLocaleString(intlLocale)}
                        </span>
                        <span className="text-[11.5px] text-[var(--muted)]">{t('common.dayUnit')}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isMobile ? (
        <Sheet
          open={editorOpen}
          onOpenChange={(next) => {
            if (next) setEditorOpen(true);
            else dismiss();
          }}
        >
          <SheetContent
            side="bottom"
            showCloseButton={false}
            onOpenAutoFocus={(e) => {
              if (!window.matchMedia?.('(pointer: fine)').matches) e.preventDefault();
            }}
            className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden bg-[var(--bg)] p-0"
          >
            <SheetHeader className="shrink-0 border-b border-[var(--line-2)] px-4 pt-1 pb-2.5">
              <SheetTitle className="text-center text-[15px] font-semibold">
                {form.id ? t('common.edit') : t('days.new')}
              </SheetTitle>
              <SheetDescription className="sr-only">{t('days.modalDesc')}</SheetDescription>
            </SheetHeader>
            {editorBody}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
          <DialogContent className="flex max-h-[86dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[460px]">
            <DialogHeader className="shrink-0 border-b border-[var(--line-2)] px-4 py-3">
              <DialogTitle className="text-[15px]">{form.id ? t('common.edit') : t('days.new')}</DialogTitle>
              <DialogDescription className="sr-only">{t('days.modalDesc')}</DialogDescription>
            </DialogHeader>
            {editorBody}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
export default DaysPage;
