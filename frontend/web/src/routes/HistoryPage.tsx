import { ItemGroups } from '@/components/ItemGroups';
import { Skeleton } from '@/components/ui/skeleton';
import { useHistory } from '@/lib/queries';
import { Panel } from '@/components/ui/panel';

/**
 * History: how much got done, then the past in the same day grouping the
 * board uses. The numbers are the week's, because "am I keeping up" is a
 * weekly question, not a daily one.
 */
export default function HistoryPage() {
  const history = useHistory();
  const data = history.data;
  const groups = (data?.groups ?? []).filter((group) => (group.Items ?? []).length > 0);
  const delta = (data?.done_this_week ?? 0) - (data?.done_last_week ?? 0);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">历史</h1>

      {data && (
        <Panel className="overflow-hidden">
          <dl className="grid grid-cols-3 divide-x text-center">
            {[
              ['本周完成', data.done_this_week],
              ['上周完成', data.done_last_week],
              ['较上周', delta === 0 ? '持平' : delta > 0 ? `+${delta}` : delta],
            ].map(([label, value]) => (
              <div key={label} className="py-3">
                <dt className="section-title">{label}</dt>
                <dd className="mt-1 text-[20px] font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      )}

      {history.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : history.error && !data ? (
        <p role="alert">{history.error.message}</p>
      ) : groups.length === 0 ? (
        <p className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] px-4 py-10 text-center text-[12.5px] text-[var(--muted)]">
          还没有过去的事项。
        </p>
      ) : (
        <ItemGroups groups={groups} />
      )}
    </div>
  );
}
