import { useMemo, useState } from 'react';
import { CalendarDays, CheckSquare } from 'lucide-react';
import { toast } from 'sonner';
import type { Priority } from '@today/shared';
import { BulkActionBar } from '@/components/BulkActionBar';
import { useConfirm } from '@/components/Confirm';
import { ItemGroups } from '@/components/ItemGroups';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton, TaskListSkeleton } from '@/components/ui/skeleton';
import { api, formatUserError } from '@/lib/api';
import { flagsForPriority } from '@/lib/priority';
import { isoDate, tomorrow } from '@/lib/schedule';
import { useRefreshLists, useUpcoming } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';

/**
 * Upcoming: grouped by day, with the same rows as Today so nothing has to be
 * relearned. Overdue comes first because it is the one group people act on.
 */
export default function UpcomingPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const upcoming = useUpcoming();
  const refresh = useRefreshLists();
  const confirm = useConfirm();
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const groups = useMemo(
    () => (upcoming.data?.groups ?? []).filter((group) => (group.Items ?? []).length > 0),
    [upcoming.data?.groups],
  );
  const allOpenIds = useMemo(() => {
    const ids: string[] = [];
    for (const g of groups) {
      if (g.Label.startsWith('已完成') || g.Label.toLowerCase().startsWith('done')) continue;
      for (const it of g.Items ?? []) {
        if (it.status === 'open') ids.push(it.id);
      }
    }
    return ids;
  }, [groups]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const exitBulk = () => {
    setBulkMode(false);
    setSelectedIds([]);
  };
  const toggleAll = () => {
    setSelectedIds((prev) => (prev.length === allOpenIds.length ? [] : allOpenIds));
  };
  const runBulkPatch = async (patch: Parameters<typeof api.patch>[1], label: string) => {
    if (selectedIds.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedIds.map((id) => api.patch(id, patch)));
      await refresh();
      toast.success(label);
      exitBulk();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBulkBusy(false);
    }
  };
  const handleBulkDelete = async () => {
    if (selectedIds.length === 0 || bulkBusy) return;
    const ok = await confirm(
      t('today.bulkDeleteTitle', { count: selectedIds.length }),
      t('today.bulkDeleteDesc'),
      true,
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedIds.map((id) => api.remove(id)));
      await refresh();
      toast.success(t('today.bulkDeleted', { count: selectedIds.length }));
      exitBulk();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className={embedded ? 'flex flex-col gap-3' : 'flex flex-col gap-4'}>
      {!embedded && (
        <PageHeader
          title={t('nav.upcoming')}
          bordered={false}
          actions={
            allOpenIds.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant={bulkMode ? 'secondary' : 'outline'}
                onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
                className="ml-auto md:ml-0"
              >
                <CheckSquare className="size-3.5" />
                {bulkMode ? t('common.exitMultiSelect') : t('common.multiSelect')}
              </Button>
            ) : null
          }
        />
      )}

      {bulkMode && allOpenIds.length > 0 && (
        <BulkActionBar
          selectedIds={selectedIds}
          totalCount={allOpenIds.length}
          busy={bulkBusy}
          onToggleAll={toggleAll}
          onCancel={exitBulk}
          onMoveTomorrow={() => {
            const nextDay = tomorrow(isoDate(new Date()));
            void runBulkPatch(
              { date: nextDay },
              t('today.bulkMovedTomorrow', { count: selectedIds.length }),
            );
          }}
          onSetPriority={(priority: Priority) =>
            void runBulkPatch(
              flagsForPriority(priority),
              t('today.bulkUpdatedPriority', { count: selectedIds.length }),
            )
          }
          onMoveCategory={(categoryId) =>
            void runBulkPatch(
              { category_id: categoryId },
              t('today.bulkMovedList', { count: selectedIds.length }),
            )
          }
          onDelete={() => void handleBulkDelete()}
        />
      )}

      {upcoming.isPending ? (
        <div className="space-y-3">
          <div className="space-y-2">
            <Skeleton className="h-4 w-24 rounded-full" />
            <TaskListSkeleton rows={3} />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-20 rounded-full" />
            <TaskListSkeleton rows={2} />
          </div>
        </div>
      ) : upcoming.error && !upcoming.data ? (
        <InlineAlert>{formatUserError(upcoming.error)}</InlineAlert>
      ) : groups.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="size-6" />}
          title={t('upcoming.emptyTitle')}
          compact
        />
      ) : (
        <ItemGroups
          groups={groups}
          upcoming
          bulkMode={bulkMode}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onEnterBulkWith={(id) => {
            setBulkMode(true);
            setSelectedIds([id]);
          }}
          firstGroupAction={
            embedded && allOpenIds.length > 0 ? (
              <Button
                type="button"
                size="xs"
                variant={bulkMode ? 'secondary' : 'outline'}
                onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
              >
                <CheckSquare className="size-3.5" />
                {bulkMode ? t('common.exitMultiSelect') : t('common.multiSelect')}
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}
