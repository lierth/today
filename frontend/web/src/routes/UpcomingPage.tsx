import { ItemGroups } from '@/components/ItemGroups';
import { Skeleton } from '@/components/ui/skeleton';
import { useUpcoming } from '@/lib/queries';

/**
 * Upcoming: grouped by day, with the same rows as Today so nothing has to be
 * relearned. "已逾期" comes first because it is the one group people act on.
 */
export default function UpcomingPage() {
  const upcoming = useUpcoming();
  const groups = (upcoming.data?.groups ?? []).filter((group) => (group.Items ?? []).length > 0);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">即将到来</h1>

      {upcoming.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : upcoming.error && !upcoming.data ? (
        <p role="alert">{upcoming.error.message}</p>
      ) : groups.length === 0 ? (
        <div className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] px-4 py-10 text-center">
          <p className="text-[12.5px] text-[var(--muted)]">接下来没有安排。</p>
        </div>
      ) : (
        <ItemGroups groups={groups} upcoming />
      )}
    </div>
  );
}
