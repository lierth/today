import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Check,
  CreditCard,
  ExternalLink,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  SubCategory,
  SubCurrency,
  SubCycle,
  SubRenewPayload,
  Subscription,
} from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import {
  keys,
  useCreateSubscription,
  useDeleteSubscription,
  useRenewSubscription,
  useSubscriptions,
  useUpdateSubscription,
} from '@/lib/queries';
import {
  formatCnyCompact,
  formatSubAmount,
  safeManageUrl,
  SUB_CATEGORIES,
  SUB_CATEGORY_LABEL_KEY,
  SUB_CURRENCIES,
  SUB_CYCLE_LABEL_KEY,
  SUB_CYCLE_SHORT_KEY,
  SUB_CYCLES,
  SUB_PRESETS,
  type SubPreset,
} from '@/lib/subscriptions';
import { isoDate } from '@/lib/schedule';
import { haptic } from '@/lib/haptics';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { useI18n } from '@/lib/i18n';
import { useConfirm } from '@/components/Confirm';
import { SubscriptionIconPicker } from '@/components/SubscriptionIconPicker';
import { SubscriptionRatesButton } from '@/components/SubscriptionRatesButton';
import { resolveSubscriptionIcon, SubscriptionIcon } from '@/lib/subscriptionIcons';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { Toggle } from '@/components/Toggle';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ResponsiveModal } from '@/components/ui/responsive-modal';
import { StatTile } from '@/components/ui/stat-tile';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { TaskListSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

type SubTab = 'active' | 'due' | 'archived';

interface RenewFormState {
  paid_date: string;
  amount: string;
  currency: SubCurrency;
  cycle: SubCycle;
  next_date: string;
  note: string;
}

interface SubFormState {
  id?: string;
  name: string;
  amount: string;
  currency: SubCurrency;
  cycle: SubCycle;
  next_date: string;
  remind_days_before: number;
  auto_renew: boolean;
  category: SubCategory;
  icon: string;
  manage_url: string;
  notes: string;
}

function emptyForm(todayKey: string): SubFormState {
  return {
    name: '',
    amount: '',
    currency: 'CNY',
    cycle: 'monthly',
    next_date: todayKey,
    remind_days_before: 3,
    auto_renew: true,
    category: 'tools',
    icon: '',
    manage_url: '',
    notes: '',
  };
}

const REMIND_OPTIONS = [-1, 0, 1, 3, 7, 14] as const;

export function SubscriptionsPage({
  embedded = false,
  createSignal = 0,
}: {
  embedded?: boolean;
  createSignal?: number;
} = {}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const subsQuery = useSubscriptions();
  const createMut = useCreateSubscription();
  const updateMut = useUpdateSubscription();
  const renewMut = useRenewSubscription();
  const deleteMut = useDeleteSubscription();

  const [tab, setTab] = useState<SubTab>('active');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Subscription | null>(null);
  const [form, setForm] = useState<SubFormState>(() => emptyForm(isoDate(new Date())));
  const [saving, setSaving] = useState(false);
  const [renewTarget, setRenewTarget] = useState<Subscription | null>(null);
  const [renewForm, setRenewForm] = useState<RenewFormState>(() => ({
    paid_date: isoDate(new Date()),
    amount: '',
    currency: 'CNY',
    cycle: 'monthly',
    next_date: '',
    note: '',
  }));
  const [renewSaving, setRenewSaving] = useState(false);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);

  const todayKey = subsQuery.data?.today ?? isoDate(new Date());
  const list = subsQuery.data?.subscriptions ?? [];
  const summary = subsQuery.data?.summary;

  const activeList = useMemo(() => list.filter((s) => s.status === 'active'), [list]);
  const activeCurrencies = useMemo(() => activeList.map((s) => s.currency), [activeList]);
  const dueList = useMemo(
    () => activeList.filter((s) => s.days_delta <= 7),
    [activeList],
  );
  const archivedList = useMemo(
    () => list.filter((s) => s.status === 'cancelled' || s.status === 'paused'),
    [list],
  );

  const visibleList =
    tab === 'due' ? dueList : tab === 'archived' ? archivedList : activeList;

  const historyQuery = useQuery({
    queryKey: editing
      ? keys.subscriptionHistory(editing.id)
      : (['subscriptions', 'history', ''] as const),
    queryFn: () => api.subscriptionHistory(editing!.id),
    enabled: Boolean(editorOpen && editing),
  });
  const historyLogs = useMemo(() => historyQuery.data?.logs ?? [], [historyQuery.data?.logs]);
  const historyTotalCnyCents = useMemo(
    () => historyLogs.reduce((acc, log) => acc + (log.amount_cny_cents ?? 0), 0),
    [historyLogs],
  );

  const nearestDue = useMemo(() => {
    if (summary?.next_due) return summary.next_due;
    const sorted = [...activeList].sort((a, b) => a.days_delta - b.days_delta);
    return sorted[0] ?? null;
  }, [summary?.next_due, activeList]);

  const previewIcon = useMemo(
    () =>
      resolveSubscriptionIcon({
        icon: form.icon,
        name: form.name,
        manage_url: form.manage_url,
        category: form.category,
      }),
    [form.icon, form.name, form.manage_url, form.category],
  );

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(todayKey));
    setEditorOpen(true);
  };

  const lastCreateSignalRef = useRef(createSignal);
  useEffect(() => {
    if (createSignal > 0 && createSignal !== lastCreateSignalRef.current) {
      lastCreateSignalRef.current = createSignal;
      setEditing(null);
      setForm(emptyForm(todayKey));
      setEditorOpen(true);
    }
  }, [createSignal, todayKey]);

  const openEdit = (sub: Subscription) => {
    setEditing(sub);
    setForm({
      id: sub.id,
      name: sub.name,
      amount: sub.amount_cents ? String(Number((sub.amount_cents / 100).toFixed(2))) : '0',
      currency: sub.currency,
      cycle: sub.cycle,
      next_date: sub.effective_date || sub.next_date || todayKey,
      remind_days_before: sub.remind_days_before,
      auto_renew: sub.auto_renew,
      category: sub.category || 'other',
      icon: sub.icon ?? '',
      manage_url: sub.manage_url ?? '',
      notes: sub.notes ?? '',
    });
    setEditorOpen(true);
  };

  const forceCloseEditor = () => {
    setEditorOpen(false);
    setEditing(null);
  };
  const { dismiss } = useModalHistory(editorOpen, forceCloseEditor, 'subscription-editor');

  const openRenewModal = (sub: Subscription) => {
    setRenewTarget(sub);
    setRenewForm({
      paid_date: todayKey,
      amount: sub.amount_cents ? String(Number((sub.amount_cents / 100).toFixed(2))) : '0',
      currency: sub.currency,
      cycle: sub.cycle,
      next_date: '',
      note: '',
    });
  };

  const applyPreset = (preset: SubPreset) => {
    haptic('light');
    setForm((prev) => ({
      ...prev,
      name: preset.name,
      amount: preset.amount,
      currency: preset.currency,
      cycle: preset.cycle,
      category: preset.category,
      icon: preset.icon ?? '',
      remind_days_before: preset.remind_days_before,
      manage_url: preset.manage_url ?? '',
    }));
  };

  const handleSave = async () => {
    if (saving) return;
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      toast.error(t('subs.nameRequired'));
      return;
    }
    const parsedAmount = Number(form.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      toast.error(t('subs.amountInvalid'));
      return;
    }
    if (!form.next_date) {
      toast.error(t('subs.dateRequired'));
      return;
    }
    const trimmedUrl = form.manage_url.trim();
    if (trimmedUrl && !safeManageUrl(trimmedUrl)) {
      toast.error(t('subs.urlInvalid'));
      return;
    }

    const payload = {
      name: trimmedName,
      amount_cents: Math.round(parsedAmount * 100),
      currency: form.currency,
      cycle: form.cycle,
      next_date: form.next_date,
      remind_days_before: form.remind_days_before,
      auto_renew: form.auto_renew,
      category: form.category,
      icon: form.icon,
      manage_url: trimmedUrl,
      notes: form.notes.trim(),
    };

    setSaving(true);
    try {
      if (form.id) {
        await updateMut.mutateAsync({ id: form.id, body: payload });
        toast.success(t('subs.updatedToast'));
      } else {
        await createMut.mutateAsync(payload);
        toast.success(t('subs.createdToast'));
      }
      dismiss();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitRenew = async () => {
    if (!renewTarget || renewSaving) return;
    const parsedAmount = Number(renewForm.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      toast.error(t('subs.amountInvalid'));
      return;
    }
    const payload: SubRenewPayload = {
      paid_date: renewForm.paid_date || todayKey,
      amount_cents: Math.round(parsedAmount * 100),
      currency: renewForm.currency,
      cycle: renewForm.cycle,
    };
    const nextDate = renewForm.next_date.trim();
    if (nextDate) payload.next_date = nextDate;
    const note = renewForm.note.trim();
    if (note) payload.note = note;

    setRenewSaving(true);
    try {
      const res = await renewMut.mutateAsync({ id: renewTarget.id, payload });
      haptic('success');
      const updated = res?.subscription;
      const nextDue = updated?.effective_date || updated?.next_date || '';
      toast.success(
        t('subs.renewedToast', { name: renewTarget.name, date: nextDue }),
      );
      if (updated && editing?.id === renewTarget.id) {
        setEditing(updated);
        setForm((prev) => ({
          ...prev,
          amount: updated.amount_cents ? String(Number((updated.amount_cents / 100).toFixed(2))) : '0',
          currency: updated.currency,
          cycle: updated.cycle,
          next_date: updated.effective_date || updated.next_date || prev.next_date,
        }));
      }
      setRenewTarget(null);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setRenewSaving(false);
    }
  };

  const handleSetStatus = async (sub: Subscription, nextStatus: 'active' | 'paused' | 'cancelled') => {
    try {
      const res = await updateMut.mutateAsync({ id: sub.id, body: { status: nextStatus } });
      haptic('light');
      if (editing?.id === sub.id) {
        setEditing(res?.subscription ?? { ...sub, status: nextStatus });
      }
      toast.success(
        nextStatus === 'cancelled'
          ? t('subs.archivedToast', { name: sub.name })
          : nextStatus === 'paused'
            ? t('subs.pausedToast', { name: sub.name })
            : t('subs.resumedToast', { name: sub.name }),
      );
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const handleDeleteLog = async (logId: string) => {
    if (!editing || deletingLogId) return;
    setDeletingLogId(logId);
    try {
      await api.deleteSubscriptionLog(editing.id, logId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.subscriptions }),
        queryClient.invalidateQueries({ queryKey: keys.subscriptionHistory(editing.id) }),
      ]);
      toast.success(t('common.deleted'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setDeletingLogId(null);
    }
  };

  const handleDelete = async (sub: Subscription) => {
    const ok = await confirm(
      t('subs.deleteTitle', { name: sub.name }),
      t('subs.deleteDesc'),
      true,
    );
    if (!ok) return;
    try {
      await deleteMut.mutateAsync(sub.id);
      toast.success(t('subs.deletedToast'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const deltaLabel = (days: number) => {
    if (days < 0) return t('subs.overdueDays', { days: Math.abs(days) });
    if (days === 0) return t('subs.dueToday');
    return t('subs.dueInDays', { days });
  };

  const deltaBadgeTone = (days: number) => {
    if (days <= 0) return 'bg-[var(--error-soft)] text-[var(--error)]';
    if (days <= 3) return 'bg-[var(--warning-soft)] text-[var(--warning)]';
    if (days <= 7) return 'bg-[var(--accent-soft)] text-[var(--accent)]';
    return 'bg-[var(--surface-2)] text-[var(--muted)]';
  };

  const editorBody = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3.5 overflow-y-auto px-4 pb-3 md:px-0">
      {editing && (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)]/60 p-2.5">
          {editing.status === 'active' ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="flex-1"
                onClick={() => openRenewModal(editing)}
              >
                <Check className="size-3.5 text-[var(--success)]" />
                {t('subs.actionRecordRenewal')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleSetStatus(editing, 'cancelled')}
              >
                <Archive className="size-3.5" />
                {t('subs.actionArchive')}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => void handleSetStatus(editing, 'active')}
            >
              <Play className="size-3.5" />
              {t('subs.actionResume')}
            </Button>
          )}
        </div>
      )}

      {!form.id && (
        <div className="flex flex-wrap gap-1.5">
          {SUB_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--fg-2)] transition-colors hover:border-[var(--accent-line)] hover:text-[var(--accent)]"
            >
              <SubscriptionIcon sub={preset} className="size-3.5" />
              {preset.name}
            </button>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        <label className="block text-[12px] font-medium text-[var(--muted)]">
          {t('subs.fieldName')}
        </label>
        <div className="grid grid-cols-[auto_1fr] items-center gap-2">
          <SubscriptionIconPicker
            value={form.icon}
            previewIcon={previewIcon}
            onChange={(icon) => setForm((p) => ({ ...p, icon }))}
            disabled={saving}
          />
          <Input
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            placeholder={t('subs.namePlaceholder')}
            maxLength={80}
          />
        </div>
      </div>

      <div className="grid grid-cols-[1fr_110px] gap-2.5">
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[var(--muted)]">
            {t('subs.fieldAmount')}
          </label>
          <Input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={form.amount}
            onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
            placeholder="0.00"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[var(--muted)]">
            {t('subs.fieldCurrency')}
          </label>
          <Select
            value={form.currency}
            onValueChange={(v) => setForm((p) => ({ ...p, currency: v as SubCurrency }))}
          >
            <SelectTrigger aria-label={t('subs.fieldCurrency')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUB_CURRENCIES.map((cur) => (
                <SelectItem key={cur} value={cur}>
                  {cur}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[var(--muted)]">
            {t('subs.fieldCycle')}
          </label>
          <Select
            value={form.cycle}
            onValueChange={(v) => setForm((p) => ({ ...p, cycle: v as SubCycle }))}
          >
            <SelectTrigger aria-label={t('subs.fieldCycle')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUB_CYCLES.map((cycle) => (
                <SelectItem key={cycle} value={cycle}>
                  {t(SUB_CYCLE_LABEL_KEY[cycle])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[var(--muted)]">
            {t('subs.fieldCategory')}
          </label>
          <Select
            value={form.category}
            onValueChange={(v) => setForm((p) => ({ ...p, category: v as SubCategory }))}
          >
            <SelectTrigger aria-label={t('subs.fieldCategory')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUB_CATEGORIES.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {t(SUB_CATEGORY_LABEL_KEY[cat])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[var(--muted)]">
            {t('subs.fieldNextDate')}
          </label>
          <DatePicker
            value={form.next_date}
            onChange={(next_date) => setForm((p) => ({ ...p, next_date }))}
            ariaLabel={t('subs.fieldNextDate')}
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[var(--muted)]">
            {t('subs.fieldRemind')}
          </label>
          <Select
            value={String(form.remind_days_before)}
            onValueChange={(v) => setForm((p) => ({ ...p, remind_days_before: Number(v) }))}
          >
            <SelectTrigger aria-label={t('subs.fieldRemind')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REMIND_OPTIONS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d < 0
                    ? t('days.remindOff')
                    : d === 0
                      ? t('days.remindSameDay')
                      : t('days.remindBefore', { days: d })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-[9px] border border-[var(--line-2)] bg-[var(--surface-2)]/60 px-3 py-2">
        <Toggle
          label={t('subs.fieldAutoRenew')}
          checked={form.auto_renew}
          onChange={(v) => setForm((p) => ({ ...p, auto_renew: v }))}
        />
      </div>

      <div className="space-y-1.5">
        <label className="block text-[12px] font-medium text-[var(--muted)]">
          {t('subs.fieldManageUrl')}
        </label>
        <Input
          type="url"
          value={form.manage_url}
          onChange={(e) => setForm((p) => ({ ...p, manage_url: e.target.value }))}
          placeholder="https://"
        />
      </div>

      <div className="space-y-1.5">
        <label className="block text-[12px] font-medium text-[var(--muted)]">
          {t('common.note')}
        </label>
        <Input
          value={form.notes}
          onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
          placeholder={t('subs.notesPlaceholder')}
        />
      </div>

      {editing && historyLogs.length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--line-2)] pt-3">
          <div className="flex items-center justify-between px-0.5 text-[11.5px] font-medium text-[var(--muted)]">
            <span>{t('subs.historyHeading', { count: historyLogs.length })}</span>
            <span className="font-mono tabular-nums">
              {t('subs.historyTotal', { amount: formatCnyCompact(historyTotalCnyCents) })}
            </span>
          </div>
          <div className="divide-y divide-[var(--line-2)] overflow-hidden rounded-[10px] border border-[var(--line)] bg-[var(--surface)]">
            {historyLogs.map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between gap-2.5 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--fg)]">
                    <span className="font-mono tabular-nums">{log.paid_date}</span>
                    {log.period_start && log.period_end && (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                        {log.period_start} → {log.period_end}
                      </span>
                    )}
                  </div>
                  {log.note && (
                    <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]">
                      {log.note}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-mono text-[12px] font-semibold tabular-nums text-[var(--fg)]">
                    {formatSubAmount(log.amount_cents, log.currency)}
                    <span className="ml-0.5 text-[10.5px] font-normal text-[var(--muted)]">
                      / {t(SUB_CYCLE_SHORT_KEY[log.cycle])}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={t('subs.deleteLogAria')}
                    disabled={deletingLogId === log.id}
                    onClick={() => void handleDeleteLog(log.id)}
                    className="grid size-7 place-items-center rounded-[7px] text-[var(--faint)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--error)] disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--line-2)] px-4 pt-2.5 pb-[calc(var(--safe-bottom)+10px)] md:px-0 md:pb-0">
        <Button type="button" variant="ghost" disabled={saving} onClick={() => dismiss()}>
          {t('common.cancel')}
        </Button>
        <Button type="button" disabled={saving} onClick={() => void handleSave()}>
          {saving ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {!embedded && (
        <PageHeader
          title={t('nav.subscriptions')}
          icon={<CreditCard className="size-5" />}
          actions={
            !isMobile ? (
              <Button type="button" size="sm" onClick={openCreate}>
                <Plus className="size-4" />
                {t('days.new')}
              </Button>
            ) : undefined
          }
        />
      )}

      {/* 3-card compact summary Bento strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <StatTile
          label={
            <span className="flex items-center justify-between gap-1.5">
              <span className="min-w-0 truncate">{t('subs.statMonthly')}</span>
              <SubscriptionRatesButton
                currencies={activeCurrencies}
                rates={subsQuery.data?.fx_rates}
                updatedAt={subsQuery.data?.fx_updated_at}
                source={subsQuery.data?.fx_source}
              />
            </span>
          }
          value={formatCnyCompact(summary?.monthly_cny_cents ?? 0)}
          sub={
            <span className="font-mono">
              {t('subs.statYearlyInline', {
                amount: formatCnyCompact(summary?.yearly_cny_cents ?? 0),
              })}
            </span>
          }
        />

        <StatTile
          label={t('subs.statNext30d')}
          value={formatCnyCompact(summary?.due_30d_cny_cents ?? 0)}
          sub={t('subs.statCountSuffix', { count: summary?.due_30d_count ?? 0 })}
        />

        <StatTile label={t('subs.statNearest')} className="col-span-2 sm:col-span-1">
          {nearestDue ? (
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="truncate text-[14px] font-semibold text-[var(--fg)]">
                {nearestDue.name}
              </span>
              <span
                className={cn(
                  'shrink-0 rounded-[5px] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                  deltaBadgeTone(nearestDue.days_delta),
                )}
              >
                {deltaLabel(nearestDue.days_delta)}
              </span>
            </div>
          ) : (
            <div className="mt-1 text-[13.5px] font-medium text-[var(--muted)]">
              {t('subs.statNoUpcoming')}
            </div>
          )}
        </StatTile>
      </div>

      <div className="flex items-center justify-between gap-2">
        <SegmentedTabs<SubTab>
          ariaLabel={t('subs.filterAria')}
          value={tab}
          onChange={setTab}
          fullWidth
          className="flex-1 md:w-auto md:flex-initial"
          options={[
            {
              value: 'active',
              label: `${t('subs.tabActive')}${activeList.length ? ` ${activeList.length}` : ''}`,
            },
            {
              value: 'due',
              label: `${t('subs.tabDue')}${dueList.length ? ` ${dueList.length}` : ''}`,
            },
            {
              value: 'archived',
              label: `${t('subs.tabArchived')}${archivedList.length ? ` ${archivedList.length}` : ''}`,
            },
          ]}
        />
        {!embedded && isMobile && (
          <Button type="button" size="sm" onClick={openCreate} className="shrink-0">
            <Plus className="size-4" />
            {t('days.new')}
          </Button>
        )}
      </div>

      <div key={tab} className="panel-stage min-w-0">
      {subsQuery.isPending && !subsQuery.data ? (
        <TaskListSkeleton rows={4} />
      ) : subsQuery.error && !subsQuery.data ? (
        <InlineAlert>{formatUserError(subsQuery.error)}</InlineAlert>
      ) : visibleList.length === 0 ? (
        <EmptyState
          tone="accent"
          icon={<CreditCard className="size-5" />}
          title={t('subs.emptyTitle')}
          description={t('subs.emptyDesc')}
          action={
            tab === 'active' ? (
              <Button type="button" size="sm" onClick={openCreate}>
                <Plus className="size-3.5" />
                {t('subs.addFirst')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2">
          {visibleList.map((sub) => {
            const url = safeManageUrl(sub.manage_url);
            return (
              <Panel key={sub.id} className="flex flex-col justify-between gap-3 p-3.5">
                <div className="flex items-start justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => openEdit(sub)}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left transition-opacity active:opacity-80"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'entity-icon-well-keycap mt-0.5 grid size-9 shrink-0 place-items-center',
                        sub.status === 'active'
                          ? 'text-[var(--fg)]'
                          : 'text-[var(--muted)] opacity-70',
                      )}
                    >
                      <SubscriptionIcon sub={sub} className="size-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold text-[var(--fg)]">
                          {sub.name}
                        </span>
                        {sub.status !== 'active' && (
                          <span className="shrink-0 rounded-[4px] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--muted)]">
                            {sub.status === 'cancelled'
                              ? t('subs.badgeArchived')
                              : t('subs.badgePaused')}
                          </span>
                        )}
                        {url && (
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            aria-label={t('subs.openLinkAria', { name: sub.name })}
                            className="shrink-0 text-[var(--muted)] transition-colors hover:text-[var(--accent)]"
                          >
                            <ExternalLink className="size-3.5" />
                          </a>
                        )}
                      </div>
                      <div className="mt-1 truncate text-[11.5px] text-[var(--muted)]">
                        {t(SUB_CATEGORY_LABEL_KEY[sub.category] ?? 'subs.catOther')}
                        {' · '}
                        {sub.auto_renew ? t('subs.badgeAuto') : t('subs.badgeManual')}
                        {' · '}
                        <span className="font-mono tabular-nums">{sub.effective_date}</span>
                      </div>
                      {(sub.renewal_count ?? 0) > 0 && (
                        <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--muted)]">
                          {t('subs.cardHistorySummary', {
                            count: sub.renewal_count ?? 0,
                            amount: formatCnyCompact(sub.total_spent_cny_cents ?? 0),
                          })}
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-start gap-1">
                    <div className="text-right">
                      <div className="font-mono text-[14px] font-bold tabular-nums text-[var(--fg)]">
                        {formatSubAmount(sub.amount_cents, sub.currency)}
                        <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">
                          /{t(SUB_CYCLE_SHORT_KEY[sub.cycle])}
                        </span>
                      </div>
                      {sub.status === 'active' && (
                        <span
                          className={cn(
                            'mt-1 inline-flex rounded-[4px] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums',
                            deltaBadgeTone(sub.days_delta),
                          )}
                        >
                          {deltaLabel(sub.days_delta)}
                        </span>
                      )}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`${t('common.more')}：${sub.name}`}
                          className="-mr-1 text-[var(--muted)] hover:text-[var(--fg)]"
                        >
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" collisionPadding={8}>
                        {sub.status === 'active' ? (
                          <>
                            <DropdownMenuItem
                              onSelect={() => void handleSetStatus(sub, 'cancelled')}
                            >
                              <Archive className="size-3.5" />
                              {t('subs.actionArchiveFull')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => void handleSetStatus(sub, 'paused')}
                            >
                              <Pause className="size-3.5" />
                              {t('subs.actionPause')}
                            </DropdownMenuItem>
                          </>
                        ) : (
                          <DropdownMenuItem onSelect={() => void handleSetStatus(sub, 'active')}>
                            <Play className="size-3.5" />
                            {t('subs.actionResume')}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => void handleDelete(sub)}
                        >
                          <Trash2 className="size-3.5" />
                          {t('common.delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                {sub.status === 'active' && (
                  <div className="flex items-center justify-end border-t border-[var(--line-2)] pt-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={renewMut.isPending}
                      onClick={() => openRenewModal(sub)}
                    >
                      <Check className="size-3 text-[var(--success)]" />
                      {t('subs.actionRenewed')}
                    </Button>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}
      </div>

      <ResponsiveModal
        open={editorOpen}
        onOpenChange={(o) => {
          if (!o) {
            if (saving) return;
            dismiss();
          }
        }}
        title={form.id ? t('subs.editTitle') : t('subs.createTitle')}
        description={t('subs.editorAria')}
        mobileShowCloseButton
        mobileContentClassName="flex max-h-[min(88dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))] flex-col gap-0 overflow-hidden bg-background px-0 pb-0"
        mobileHeaderClassName="-mt-0.5 mb-2 flex h-8 shrink-0 flex-row items-center gap-0 border-b-0 px-4 pt-0 pb-0 pr-10"
        mobileTitleClassName="text-left leading-none"
        desktopContentClassName="flex max-w-[460px] flex-col gap-0 overflow-hidden p-5 pb-4"
        desktopHeaderClassName="mb-3 shrink-0 border-b-0 p-0"
        desktopTitleClassName=""
      >
        {editorBody}
      </ResponsiveModal>

      <ResponsiveModal
        open={Boolean(renewTarget)}
        onOpenChange={(o) => {
          if (!o && !renewSaving) setRenewTarget(null);
        }}
        title={t('subs.renewModalTitle')}
        description={
          renewTarget ? `${renewTarget.name} · ${t('subs.renewModalDesc')}` : t('subs.renewModalDesc')
        }
        mobileShowCloseButton
        mobileContentClassName="max-h-[min(88dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))] gap-0 overflow-y-auto bg-background px-4 pb-[calc(20px+var(--safe-bottom))]"
        mobileHeaderClassName="-mt-0.5 mb-3 flex h-8 flex-row items-center gap-0 border-b-0 p-0 pr-10"
        mobileTitleClassName="text-left leading-none"
        desktopContentClassName="max-w-[420px] gap-4 overflow-y-auto p-5"
        desktopHeaderClassName="border-b-0 p-0"
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-[1fr_110px] gap-2.5">
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--muted)]">
                {t('subs.fieldAmount')}
              </label>
              <Input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                aria-label={t('subs.fieldAmount')}
                value={renewForm.amount}
                onChange={(e) => setRenewForm((p) => ({ ...p, amount: e.target.value }))}
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--muted)]">
                {t('subs.fieldCurrency')}
              </label>
              <Select
                value={renewForm.currency}
                onValueChange={(v) => setRenewForm((p) => ({ ...p, currency: v as SubCurrency }))}
              >
                <SelectTrigger aria-label={t('subs.fieldCurrency')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUB_CURRENCIES.map((cur) => (
                    <SelectItem key={cur} value={cur}>
                      {cur}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--muted)]">
                {t('subs.fieldCycle')}
              </label>
              <Select
                value={renewForm.cycle}
                onValueChange={(v) => setRenewForm((p) => ({ ...p, cycle: v as SubCycle }))}
              >
                <SelectTrigger aria-label={t('subs.fieldCycle')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUB_CYCLES.map((cycle) => (
                    <SelectItem key={cycle} value={cycle}>
                      {t(SUB_CYCLE_LABEL_KEY[cycle])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--muted)]">
                {t('subs.fieldPaidDate')}
              </label>
              <DatePicker
                value={renewForm.paid_date}
                onChange={(paid_date) => setRenewForm((p) => ({ ...p, paid_date }))}
                ariaLabel={t('subs.fieldPaidDate')}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[12px] font-medium text-[var(--muted)]">
                {t('subs.fieldNextDateOptional')}
              </label>
              {renewForm.next_date && (
                <button
                  type="button"
                  onClick={() => setRenewForm((p) => ({ ...p, next_date: '' }))}
                  className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  {t('subs.renewClearDate')}
                </button>
              )}
            </div>
            <DatePicker
              value={renewForm.next_date}
              onChange={(next_date) => setRenewForm((p) => ({ ...p, next_date }))}
              ariaLabel={t('subs.fieldNextDateOptional')}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[12px] font-medium text-[var(--muted)]">
              {t('common.note')}
            </label>
            <Input
              value={renewForm.note}
              onChange={(e) => setRenewForm((p) => ({ ...p, note: e.target.value }))}
              placeholder={t('subs.renewNotePlaceholder')}
              maxLength={200}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              disabled={renewSaving}
              onClick={() => setRenewTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={renewSaving}
              onClick={() => void handleSubmitRenew()}
            >
              {renewSaving ? t('common.saving') : t('subs.actionConfirmRenew')}
            </Button>
          </div>
        </div>
      </ResponsiveModal>
    </div>
  );
}

export default SubscriptionsPage;
