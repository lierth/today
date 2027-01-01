import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Undo2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, formatUserError } from '@/lib/api';
import { keys, useRefreshLists, useSettings } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import { useConfirm } from '@/components/Confirm';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CardListSkeleton } from '@/components/ui/skeleton';

const TRASH_KEEP_PRESETS = ['3', '7', '14', '30', '90'];

function buildKeepOptions(raw?: string): { value: string; options: string[] } {
  const trimmed = (raw ?? '').trim();
  const parsed = Number.parseInt(trimmed, 10);
  const value = Number.isInteger(parsed) && parsed >= 1 && parsed <= 365 ? String(parsed) : '14';
  const options = TRASH_KEEP_PRESETS.includes(value)
    ? TRASH_KEEP_PRESETS
    : [...TRASH_KEEP_PRESETS, value].sort((a, b) => Number(a) - Number(b));
  return { value, options };
}

export default function TrashPage() {
  const { t, intlLocale } = useI18n();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['trash'], queryFn: api.trash, refetchInterval: 60000 });
  const settings = useSettings();
  const refresh = useRefreshLists();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('');
  const rows = query.data ?? [];
  const { value: keepDays, options: keepOptions } = buildKeepOptions(
    settings.data?.settings?.['trash_keep_days'],
  );

  async function updateKeepDays(v: string) {
    try {
      await api.updateSettings({ trash_keep_days: v });
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.settings }),
        client.invalidateQueries({ queryKey: ['trash'] }),
      ]);
      toast.success(t('trash.keepUpdated'));
    } catch (e) {
      toast.error(formatUserError(e));
    }
  }
  // Only fold days deleted with their master. An earlier single deletion stays visible.
  const counts = new Map<string, number>();
  const masters = new Map(rows.filter((row) => row.rrule).map((row) => [row.id, row]));
  for (const row of rows) {
    if (row.series_id && masters.get(row.series_id)?.deleted_at === row.deleted_at) {
      counts.set(row.series_id, (counts.get(row.series_id) ?? 0) + 1);
    }
  }
  async function run(job: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await job();
      await refresh();
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(false);
    }
  }
  async function emptyTrash() {
    if (busy || rows.length === 0) return;
    const ok = await confirm(
      t('trash.emptyTitle'),
      t('trash.emptyDesc', { count: rows.length }),
      true,
    );
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const results = await Promise.allSettled(rows.map((item) => api.deleteForever(item.id)));
      const failed = results.filter((r) => r.status === 'rejected').length;
      await refresh();
      if (failed > 0) {
        toast.error(t('trash.emptyPartialErr', { ok: rows.length - failed, failed }));
      } else {
        toast.success(t('trash.emptyDone'));
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('nav.trash')}
        bordered={false}
        actions={
          <>
            <Select value={keepDays} onValueChange={(v) => void updateKeepDays(v)}>
              <SelectTrigger
                aria-label={t('trash.keepDaysAria')}
                className="h-8 w-auto min-w-[112px] text-[12.5px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {keepOptions.map((d) => (
                  <SelectItem key={d} value={d}>
                    {t('trash.keepDaysOption', { days: d })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {rows.length > 0 && (
              <Button
                type="button"
                variant="destructiveOutline"
                size="sm"
                disabled={busy}
                onClick={() => void emptyTrash()}
              >
                <Trash2 className="size-3.5" />
                {t('trash.emptyAction')}
              </Button>
            )}
          </>
        }
      />
      {(error || query.error) && (
        <InlineAlert>{error || formatUserError(query.error)}</InlineAlert>
      )}
      {query.isPending && !query.data ? (
        <Panel className="overflow-hidden">
          <CardListSkeleton rows={4} />
        </Panel>
      ) : !query.data && query.error ? null : rows.length === 0 ? (
        <EmptyState
          icon={<Trash2 className="size-6" />}
          title={t('trash.emptyStateTitle')}
          compact
        />
      ) : (
        <Panel className="overflow-hidden">
          {rows.map((item) => {
            const parent = item.series_id ? masters.get(item.series_id) : undefined;
            const nested = parent && parent.deleted_at === item.deleted_at;
            if (nested && expanded !== item.series_id) return null;
            const count = counts.get(item.id);
            const name = item.series_id ? item.title + ' ' + item.date_local : item.title;
            return (
              <div
                key={item.id}
                className="flex min-h-12 items-center gap-2 border-t border-[var(--line-2)] px-3.5 py-2 first:border-t-0"
              >
                <div className={nested ? 'min-w-0 flex-1 pl-4' : 'min-w-0 flex-1'}>
                  {count ? (
                    <button
                      type="button"
                      className="group flex max-w-full items-center gap-1 text-left rounded-sm"
                      aria-expanded={expanded === item.id}
                      onClick={() => setExpanded(expanded === item.id ? '' : item.id)}
                    >
                      <ChevronRight className="size-3.5 shrink-0 group-aria-expanded:rotate-90" />
                      <span className="line-clamp-2 wrap-anywhere">{item.title}</span>
                      <span className="shrink-0 text-[12px] text-ctl-fg">
                        {t('common.itemsCount', { count: count + 1 })}
                      </span>
                    </button>
                  ) : nested ? (
                    <p className="line-clamp-2 wrap-anywhere">
                      {item.date_local}
                      {item.title !== parent.title && ' · ' + item.title}
                    </p>
                  ) : (
                    <p className="line-clamp-2 wrap-anywhere">{item.title}</p>
                  )}
                  {!nested && (
                    <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                      {item.series_id && (
                        <span className="whitespace-nowrap">{item.date_local} · </span>
                      )}
                      {t('trash.deleteAfter', {
                        time: item.deleted_at
                          ? new Date(
                              new Date(item.deleted_at).getTime() + Number(keepDays) * 86400000,
                            ).toLocaleString(intlLocale, {
                              month: 'numeric',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '',
                      })}
                    </p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={t('trash.restoreAria', {
                    action: item.rrule ? t('trash.restoreSeries') : t('trash.restore'),
                    name,
                  })}
                  onClick={() => void run(() => api.restore(item.id))}
                >
                  <Undo2 className="size-3.5" />
                  {item.rrule ? t('trash.restoreSeries') : t('trash.restore')}
                </Button>
                <Button
                  variant="destructiveOutline"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={t('trash.purgeAria', { name })}
                  onClick={() =>
                    void confirm(
                      t('trash.purgeTitle'),
                      count
                        ? t('trash.purgeSeriesDesc', { name })
                        : t('trash.purgeItemDesc', { name }),
                    ).then((ok) => {
                      if (ok) void run(() => api.deleteForever(item.id));
                    })
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}
