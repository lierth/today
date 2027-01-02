import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, Pin, Plus, Repeat, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { DayEvent, DayKind, DayRepeat } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useI18n, type TranslateFn } from '@/lib/i18n';
import { keys } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { DAY_ICONS, getLucideIcon } from '@/lib/icons';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { haptic } from '@/lib/haptics';
import { useConfirm } from '@/components/Confirm';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { SubscriptionsPage } from './SubscriptionsPage';
import { Toggle } from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DatePicker } from '@/components/ui/date-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ResponsiveModal } from '@/components/ui/responsive-modal';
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

type MemorialDayKind = Exclude<DayKind, 'bucket'>;

interface DayFormState {
  id?: string;
  title: string;
  kind: MemorialDayKind;
  target_date: string;
  repeat_rule: DayRepeat;
  icon: string;
  pinned: boolean;
  remind_days_before: number;
  notes: string;
}

function emptyForm(kind: MemorialDayKind, todayKey: string): DayFormState {
  return {
    title: '',
    kind,
    target_date: todayKey,
    repeat_rule: 'none',
    icon: kind === 'countup' ? 'heart' : 'calendar',
    pinned: false,
    remind_days_before: kind === 'countdown' ? 0 : -1,
    notes: '',
  };
}

type DaysViewTab = 'memorial' | 'subscriptions';

const DAYS_TAB_STORAGE_KEY = 'today-days-tab';
const VALID_DAYS_TABS = new Set<DaysViewTab>(['memorial', 'subscriptions']);

function normalizeDaysTab(raw: string | null | undefined): DaysViewTab | null {
  if (!raw) return null;
  if (VALID_DAYS_TABS.has(raw as DaysViewTab)) return raw as DaysViewTab;
  // Migrate legacy tab values seamlessly into the unified memorial view.
  if (raw === 'countdown' || raw === 'countup' || raw === 'timeline') return 'memorial';
  return null;
}

function readSavedDaysTab(fallback: DaysViewTab): DaysViewTab {
  try {
    const parsed = normalizeDaysTab(window.sessionStorage.getItem(DAYS_TAB_STORAGE_KEY));
    if (parsed) return parsed;
  } catch {
    // Ignore storage access errors.
  }
  return fallback;
}

export function DaysPage({ initialTab }: { initialTab?: DaysViewTab } = {}) {
  const { t, intlLocale } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryTab = normalizeDaysTab(searchParams.get('tab'));
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const confirm = useConfirm();
  const [tab, setTabState] = useState<DaysViewTab>(() => {
    if (queryTab) return queryTab;
    if (initialTab && VALID_DAYS_TABS.has(initialTab)) return initialTab;
    return readSavedDaysTab('memorial');
  });
  useEffect(() => {
    if (queryTab) {
      setTabState(queryTab);
    } else if (initialTab && VALID_DAYS_TABS.has(initialTab)) {
      setTabState(initialTab);
    }
  }, [queryTab, initialTab]);
  const setTab = (next: DaysViewTab) => {
    setTabState(next);
    try {
      window.sessionStorage.setItem(DAYS_TAB_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
    if (searchParams.has('tab')) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('tab');
      setSearchParams(nextParams, { replace: true });
    }
  };
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<DayEvent | null>(null);
  const [roundNote, setRoundNote] = useState('');
  const [roundBusy, setRoundBusy] = useState(false);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
  const [subCreateSignal, setSubCreateSignal] = useState(0);
  const [form, setForm] = useState<DayFormState>(() => emptyForm('countdown', isoDate(new Date())));
  const [saving, setSaving] = useState(false);

  const daysQuery = useQuery({
    queryKey: keys.days,
    queryFn: api.days,
  });

  const isEditingCountup = editing?.kind === 'countup';
  const isEditingRecurringCountdown = editing?.kind === 'countdown' && editing.repeat_rule !== 'none';
  const supportsHistory = Boolean(editorOpen && editing && (isEditingCountup || isEditingRecurringCountdown));

  const historyQuery = useQuery({
    queryKey: editing ? keys.dayHistory(editing.id) : (['days', 'history', ''] as const),
    queryFn: () => api.dayHistory(editing!.id),
    enabled: supportsHistory,
  });
  const historyLogs = useMemo(() => historyQuery.data?.logs ?? [], [historyQuery.data?.logs]);
  const maxLogDuration = useMemo(
    () => historyLogs.reduce((max, log) => Math.max(max, log.duration_days), 0),
    [historyLogs],
  );
  const displayBestDays = isEditingCountup
    ? Math.max(maxLogDuration, editing?.days_delta ?? 0)
    : 0;

  const todayKey = daysQuery.data?.today ?? isoDate(new Date());
  const events = daysQuery.data?.events ?? [];

  const memorialEvents = useMemo(() => events.filter((e) => e.kind !== 'bucket'), [events]);
  const upcomingMemorials = useMemo(
    () => memorialEvents.filter((e) => e.kind === 'countdown' && e.days_delta >= 0),
    [memorialEvents],
  );
  const pastMemorials = useMemo(
    () => memorialEvents.filter((e) => e.kind === 'countup' || (e.kind === 'countdown' && e.days_delta < 0)),
    [memorialEvents],
  );

  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.days });

  const openCreate = (kind: MemorialDayKind = 'countdown', dateOverride?: string) => {
    setEditing(null);
    setRoundNote('');
    setForm(emptyForm(kind, dateOverride ?? todayKey));
    setEditorOpen(true);
  };

  const openEdit = (ev: DayEvent) => {
    setEditing(ev);
    setRoundNote('');
    setForm({
      id: ev.id,
      title: ev.title,
      kind: ev.kind === 'countup' ? 'countup' : 'countdown',
      target_date: ev.target_date || todayKey,
      repeat_rule: ev.repeat_rule,
      icon: ev.icon || 'calendar',
      pinned: ev.pinned,
      remind_days_before: ev.remind_days_before,
      notes: ev.notes || '',
    });
    setEditorOpen(true);
  };

  const closeEditor = () => {
    if (saving || roundBusy) return;
    setEditorOpen(false);
    setEditing(null);
    setRoundNote('');
  };
  const { dismiss } = useModalHistory(editorOpen, closeEditor, 'day-editor');

  const saveForm = async () => {
    const title = form.title.trim();
    if (!title) {
      toast.error(t('days.nameRequired'));
      return;
    }
    if (!form.target_date) {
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
      setEditing(null);
      setRoundNote('');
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
      setEditing(null);
      setRoundNote('');
      toast.success(t('common.deleted'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const runResetRound = async () => {
    if (!editing || editing.kind !== 'countup' || roundBusy) return;
    setRoundBusy(true);
    try {
      const note = roundNote.trim();
      const res = await api.resetDayEvent(editing.id, note ? { note } : {});
      haptic('medium');
      toast.success(t('days.resetSuccess', { days: res.log.duration_days }));
      setEditing(res.event);
      setForm((f) => ({ ...f, target_date: res.event.target_date }));
      setRoundNote('');
      await Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: keys.dayHistory(editing.id) }),
      ]);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setRoundBusy(false);
    }
  };

  const runCompleteRound = async () => {
    if (!editing || editing.kind !== 'countdown' || editing.repeat_rule === 'none' || roundBusy) return;
    setRoundBusy(true);
    try {
      const note = roundNote.trim();
      const res = await api.completeDayEvent(editing.id, note ? { note } : {});
      haptic('success');
      toast.success(t('days.completeCycleSuccess', { date: res.event.target_date }));
      setEditing(res.event);
      setForm((f) => ({ ...f, target_date: res.event.target_date }));
      setRoundNote('');
      await Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: keys.dayHistory(editing.id) }),
      ]);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setRoundBusy(false);
    }
  };

  const removeLog = async (logId: string) => {
    if (!editing || deletingLogId) return;
    setDeletingLogId(logId);
    try {
      await api.deleteDayEventLog(editing.id, logId);
      await Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: keys.dayHistory(editing.id) }),
      ]);
      toast.success(t('common.deleted'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setDeletingLogId(null);
    }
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
        {editing && (isEditingCountup || isEditingRecurringCountdown) && (
          <div className="space-y-2 rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)]/60 p-3">
            <Input
              aria-label={t('common.note')}
              placeholder={
                isEditingCountup
                  ? t('days.resetNotePlaceholder')
                  : t('days.completeCycleNotePlaceholder')
              }
              value={roundNote}
              onChange={(e) => setRoundNote(e.target.value)}
              maxLength={200}
              disabled={roundBusy}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full"
              disabled={roundBusy}
              onClick={() => void (isEditingCountup ? runResetRound() : runCompleteRound())}
            >
              {isEditingCountup ? (
                <>
                  <RotateCcw className="size-3.5" />
                  {t('days.resetAction')}
                </>
              ) : (
                <>
                  <Check className="size-3.5" />
                  {t('days.completeCycleAction')}
                </>
              )}
            </Button>
          </div>
        )}

        <SegmentedTabs
          ariaLabel={t('days.kindAria')}
          value={form.kind}
          onChange={(k) =>
            setForm((f) => ({
              ...f,
              kind: k,
              target_date: f.target_date || todayKey,
              repeat_rule: k === 'countdown' ? f.repeat_rule : 'none',
            }))
          }
          fullWidth
          options={[
            { value: 'countdown', label: t('days.kindCountdown') },
            { value: 'countup', label: t('days.kindCountup') },
          ]}
        />

        <Input
          aria-label={t('days.nameAria')}
          placeholder={t('days.eventPlaceholder')}
          value={form.title}
          onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          maxLength={120}
        />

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

        {supportsHistory && historyLogs.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between px-0.5 text-[11.5px] font-medium text-[var(--muted)]">
              <span>{t('days.historyHeading', { count: historyLogs.length })}</span>
              {isEditingCountup && displayBestDays > 0 && (
                <span className="font-mono tabular-nums">
                  {t('days.historyBest', { days: displayBestDays })}
                </span>
              )}
            </div>
            <div className="divide-y divide-[var(--line-2)] overflow-hidden rounded-[10px] border border-[var(--line)] bg-[var(--surface)]">
              {historyLogs.map((log) => {
                const isBest =
                  isEditingCountup &&
                  historyLogs.length > 1 &&
                  log.duration_days === maxLogDuration &&
                  maxLogDuration > 0;
                return (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2.5 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--fg)]">
                        {log.kind === 'reset' ? (
                          <span className="font-mono tabular-nums">
                            {log.started_date ? `${log.started_date} → ${log.ended_date}` : log.ended_date}
                          </span>
                        ) : (
                          <>
                            <span className="font-mono tabular-nums">
                              {t('days.historyCompletedOn', { date: log.ended_date })}
                            </span>
                            {log.duration_days > 0 && (
                              <span className="text-[11px] text-[var(--muted)]">
                                {t('days.historyInterval', { days: log.duration_days })}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      {log.note && (
                        <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]">
                          {log.note}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {log.kind === 'reset' && (
                        <div className="flex items-center gap-1">
                          {isBest && (
                            <span className="rounded-full bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">
                              {t('days.historyBestTag')}
                            </span>
                          )}
                          <span className="font-mono text-[12px] font-semibold tabular-nums text-[var(--fg)]">
                            {log.duration_days} {t('common.dayUnit')}
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        aria-label={t('days.deleteLogAria')}
                        disabled={deletingLogId === log.id}
                        onClick={() => void removeLog(log.id)}
                        className="grid size-7 place-items-center rounded-[7px] text-[var(--faint)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--error)] disabled:opacity-50"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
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
                { value: 'memorial', label: t('days.tabMemorial') },
                { value: 'subscriptions', label: t('days.tabSubscriptions') },
              ]}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (tab === 'subscriptions') setSubCreateSignal((n) => n + 1);
                else openCreate('countdown');
              }}
              className="shrink-0"
            >
              <Plus className="size-4" />
              {t('days.new')}
            </Button>
          </>
        }
      />

      <div key={tab} className="panel-stage min-w-0">
      {tab === 'subscriptions' ? (
        <SubscriptionsPage embedded createSignal={subCreateSignal} />
      ) : daysQuery.isPending && !daysQuery.data ? (
        <TaskListSkeleton rows={4} />
      ) : daysQuery.error && !daysQuery.data ? (
        <InlineAlert>{formatUserError(daysQuery.error)}</InlineAlert>
      ) : memorialEvents.length === 0 ? (
        <EmptyState
          tone="accent"
          icon={<Sparkles className="size-5" />}
          title={t('days.memorialEmptyTitle')}
          description={t('days.memorialEmptyDesc')}
          action={
            <Button type="button" size="sm" onClick={() => openCreate('countdown')}>
              <Plus className="size-3.5" />
              {t('days.addCountdown')}
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {[
            { key: 'upcoming', title: t('days.groupUpcoming'), list: upcomingMemorials },
            { key: 'past', title: t('days.groupPast'), list: pastMemorials },
          ]
            .filter((g) => g.list.length > 0)
            .map((group) => (
              <section key={group.key} className="space-y-2">
                <div className="section-title px-1">{group.title}</div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {group.list.map((ev) => {
            const Icon = getLucideIcon(ev.icon);
            const isToday = ev.kind === 'countdown' && ev.days_delta === 0;
            const isSoon = ev.kind === 'countdown' && ev.days_delta > 0 && ev.days_delta <= 7;
            const isPastCountdown = ev.kind === 'countdown' && ev.days_delta < 0;
            const span =
              ev.kind === 'countup' && ev.days_delta >= 30 ? formatYearMonthSpan(ev.days_delta, t) : '';
            const historyCount = ev.history_count ?? 0;
            const historySummary =
              historyCount <= 0
                ? ''
                : ev.kind === 'countup'
                  ? historyCount === 1 &&
                    (ev.last_duration_days ?? 0) === (ev.best_days ?? 0)
                    ? t('days.historyCountupSingle', { last: ev.last_duration_days ?? 0 })
                    : t('days.historyCountupSummary', {
                        last: ev.last_duration_days ?? 0,
                        best: ev.best_days ?? 0,
                      })
                  : ev.kind === 'countdown' && ev.repeat_rule !== 'none' && ev.last_logged_date
                    ? t('days.historyCycleSummary', {
                        date: ev.last_logged_date,
                        count: historyCount,
                      })
                    : '';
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
                  'group relative flex cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-[var(--radius-surface)] border p-4 transition-[border-color,background-color,transform] duration-[var(--dur-fast)] active:scale-[0.99]',
                  isToday
                    ? 'border-[var(--error)]/30 bg-[var(--error-soft)]'
                    : isSoon
                      ? 'border-[var(--warning)]/30 bg-[var(--warning-soft)]/50'
                      : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--line-strong)]',
                )}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className={cn(
                      'entity-icon-well grid size-10 shrink-0 place-items-center',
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
                    {historySummary && (
                      <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--muted)]">
                        {historySummary}
                      </div>
                    )}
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
              </section>
            ))}
        </div>
      )}
      </div>

      <ResponsiveModal
        open={editorOpen}
        onOpenChange={setEditorOpen}
        onMobileOpenChange={(next) => {
          if (next) setEditorOpen(true);
          else dismiss();
        }}
        title={form.id ? t('common.edit') : t('days.new')}
        description={t('days.modalDesc')}
        onOpenAutoFocus={(e) => {
          if (!window.matchMedia?.('(pointer: fine)').matches) e.preventDefault();
        }}
        desktopContentClassName="max-h-[86dvh] sm:max-w-[460px]"
      >
        {editorBody}
      </ResponsiveModal>
    </div>
  );
}
export default DaysPage;
