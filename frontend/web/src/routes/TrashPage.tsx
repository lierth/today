import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Undo2, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useRefreshLists } from '@/lib/queries';
import { useConfirm } from '@/components/Confirm';
import { Button } from '@/components/ui/button';

export default function TrashPage() {
  const query = useQuery({ queryKey: ['trash'], queryFn: api.trash, refetchInterval: 60000 });
  const refresh = useRefreshLists();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('');
  const rows = query.data ?? [];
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
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <header>
        <h1 className="page-title">回收站</h1>
        <p className="mt-1 text-[12px] text-[var(--muted)]">删除的事项保留 3 天</p>
      </header>
      {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
      <div className="overflow-hidden rounded-xl border bg-[var(--card)]">
        {query.isPending ? (
          <p className="p-4 text-[var(--muted)]">读取中…</p>
        ) : !query.data && query.error ? null : rows.length === 0 ? (
          <p className="p-8 text-center text-[var(--muted)]">回收站是空的</p>
        ) : (
          rows.map((item) => {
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
                      <span className="shrink-0 text-[12px] text-ctl-fg">{count + 1} 项</span>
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
                      {item.deleted_at
                        ? new Date(
                            new Date(item.deleted_at).getTime() + 3 * 86400000,
                          ).toLocaleString('zh-CN', {
                            month: 'numeric',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}{' '}
                      后永久删除
                    </p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={`${item.rrule ? '恢复整组' : '恢复'} ${name}`}
                  onClick={() => void run(() => api.restore(item.id))}
                >
                  <Undo2 className="size-3.5" />
                  {item.rrule ? '恢复整组' : '恢复'}
                </Button>
                <Button
                  variant="destructive"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={`永久删除 ${name}`}
                  onClick={() =>
                    void confirm(
                      '永久删除事项？',
                      count
                        ? `“${name}”的重复规则将无法恢复。其他日期仍可单独恢复。`
                        : `“${name}”将无法恢复。`,
                    ).then((ok) => {
                      if (ok) void run(() => api.deleteForever(item.id));
                    })
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
