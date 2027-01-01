import { useMemo, useState } from 'react';
import { CalendarArrowUp, Check, CheckSquare, Inbox } from 'lucide-react';
import { toast } from 'sonner';
import type { Priority } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { buildQuickCreateFields } from '@/lib/useParsedTitle';
import { flagsForPriority } from '@/lib/priority';
import { isoDate, tomorrow } from '@/lib/schedule';
import { useListKeyboardNav } from '@/lib/useListKeyboardNav';
import { useIsMobile } from '@/lib/useIsMobile';
import { useItemDialog } from '@/lib/itemDialog';
import { useI18n } from '@/lib/i18n';
import {
  useCategories,
  useInbox,
  useItemActions,
  usePatchItem,
  useRefreshLists,
  useUndo,
} from '@/lib/queries';
import { useConfirm } from '@/components/Confirm';
import { BulkActionBar } from '@/components/BulkActionBar';
import { ListSortMenu, sortItems, useListSort } from '@/components/ListSortMenu';
import { ItemRow } from '@/components/ItemRow';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { HorizonDayStamp } from '@/components/HorizonDayStamp';
import { InlineAlert } from '@/components/ui/inline-alert';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Collapsible } from '@/components/ui/collapsible';
import { InlineQuickForm } from '@/components/ui/inline-quick-form';
import { TaskListSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * Inbox: unscheduled items waiting to be triaged to a day or quadrant.
 */
export default function InboxPage() {
  const inbox = useInbox();
  const { t } = useI18n();
  const categories = useCategories();
  const refresh = useRefreshLists();
  const confirm = useConfirm();
  const { itemId, openItem, closeItem } = useItemDialog();
  const isMobile = useIsMobile();
  const actions = useItemActions();
  const patch = usePatchItem();
  const undo = useUndo();
  const [sortKey, setSortKey] = useListSort('today:sort:inbox');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const rawItems = useMemo(() => inbox.data?.items ?? [], [inbox.data?.items]);
  const categoryNameById = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c.name])),
    [categories.data],
  );
  const items = useMemo(
    () => sortItems(rawItems, sortKey, categoryNameById),
    [rawItems, sortKey, categoryNameById],
  );
  const todayKey = isoDate(new Date());
  const tomorrowKey = tomorrow(todayKey);
  const isXL =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1280px)').matches
      : false;
  const kbdNav = useListKeyboardNav({
    items,
    enabled: !isMobile && !bulkMode,
    isDockedOpen: isXL && Boolean(itemId),
    onOpen: openItem,
    onCloseDetail: closeItem,
    onToggleDone: (it, nextDone) => actions(it, () => openItem(it.id)).onToggle(nextDone),
    onSetPriority: (it, pri) => patch.mutate({ id: it.id, patch: flagsForPriority(pri) }),
    onMoveTomorrow: (it) => patch.mutate({ id: it.id, patch: { date: tomorrowKey, inbox: false } }),
    onDelete: (it) => actions(it, () => openItem(it.id)).onDelete(),
  });

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === items.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((it) => it.id));
    }
  };

  const exitBulk = () => {
    setBulkMode(false);
    setSelectedIds([]);
  };

  const quickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = draft.trim();
    if (!raw || busy) return;
    setBusy(true);
    try {
      const fields = await buildQuickCreateFields(raw);
      await api.create({
        title: fields.title,
        date: '',
        inbox: true,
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
      toast.success(t('inbox.added'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  const scheduleTo = (id: string, date: string, label: string) => {
    patch.mutate(
      { id, patch: { date, inbox: false } },
      {
        onSuccess: (res) => {
          if (res?.undo) {
            const back = res.undo;
            toast(t('inbox.scheduledTo', { label }), {
              action: {
                label: t('common.undo'),
                onClick: () => void undo(back, t('inbox.scheduledUndone')),
              },
            });
          } else {
            toast.success(t('inbox.scheduledTo', { label }));
          }
        },
      },
    );
  };

  const bulkPatch = async (body: Parameters<typeof api.patch>[1], label: string) => {
    if (selectedIds.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedIds.map((id) => api.patch(id, body)));
      await refresh();
      toast.success(label);
      exitBulk();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkDelete = async () => {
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
    <div className="flex flex-col gap-3">
      <PageHeader
        title={t('nav.inbox')}
        icon={<Inbox className="size-5" />}
        actions={
          <>
            <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--fg-2)]">
              {t('common.recordsCount', { count: items.length })}
            </span>
            {items.length > 0 && (
              <div className="flex items-center gap-1.5">
                <ListSortMenu value={sortKey} onChange={setSortKey} />
                <Button
                  type="button"
                  size="sm"
                  variant={bulkMode ? 'secondary' : 'outline'}
                  onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
                >
                  <CheckSquare className="size-3.5" />
                  {bulkMode ? t('inbox.exitOrganize') : t('inbox.bulkOrganize')}
                </Button>
              </div>
            )}
          </>
        }
      />

      <div>
        <InlineQuickForm
          value={draft}
          onChange={setDraft}
          onSubmit={quickAdd}
          ariaLabel={t('inbox.addAria')}
          placeholder={t('inbox.addPlaceholder')}
          submitLabel={t('inbox.addSubmit')}
          busy={busy}
        />

        <Collapsible open={bulkMode && items.length > 0} className="data-[open=true]:mt-3">
          <BulkActionBar
              selectedIds={selectedIds}
              totalCount={items.length}
              busy={bulkBusy}
              onToggleAll={toggleSelectAll}
              onCancel={exitBulk}
              onMoveToday={() =>
                void bulkPatch(
                  { date: todayKey, inbox: false },
                  t('inbox.bulkScheduledToday', { count: selectedIds.length }),
                )
              }
              onMoveTomorrow={() =>
                void bulkPatch(
                  { date: tomorrowKey, inbox: false },
                  t('inbox.bulkScheduledTomorrow', { count: selectedIds.length }),
                )
              }
              onSetPriority={(priority: Priority) =>
                void bulkPatch(
                  flagsForPriority(priority),
                  t('today.bulkUpdatedPriority', { count: selectedIds.length }),
                )
              }
              onMoveCategory={(categoryId) =>
                void bulkPatch(
                  { category_id: categoryId },
                  t('today.bulkMovedList', { count: selectedIds.length }),
                )
              }
              onDelete={() => void bulkDelete()}
            />
        </Collapsible>
      </div>

      {inbox.isPending && !inbox.data ? (
        <TaskListSkeleton rows={4} />
      ) : inbox.error && !inbox.data ? (
        <InlineAlert>{formatUserError(inbox.error)}</InlineAlert>
      ) : items.length === 0 ? (
        <EmptyState
          tone="accent"
          icon={<HorizonDayStamp animate className="size-6" />}
          title={t('inbox.emptyTitle')}
          description={t('inbox.emptyDesc')}
        />
      ) : (
        <Panel className="overflow-hidden">
          {items.map((item) => {
            const checked = selectedIds.includes(item.id);
            return (
              <div key={item.id} className="border-t border-[var(--line-2)] first:border-t-0">
                <div className="flex items-center">
                  {bulkMode && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      aria-label={t('today.selectItemAria', { title: item.title })}
                      onClick={() => toggleSelect(item.id)}
                      className="grid size-10 shrink-0 place-items-center"
                    >
                      <span
                        className={cn(
                          'grid size-4 place-items-center rounded-[4px] border transition-colors',
                          checked
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'border-[var(--line-strong)] bg-[var(--surface)]',
                        )}
                      >
                        {checked && <Check className="size-3 stroke-[3]" />}
                      </span>
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <ItemRow
                      {...actions(item, () => openItem(item.id))}
                      kbdSelected={kbdNav.selectedId === item.id}
                    />
                  </div>
                </div>
                {!bulkMode && (
                  <div className="flex items-center gap-1.5 border-t border-dashed border-[var(--line-2)] bg-[var(--card-2)] px-3 py-1.5">
                    <CalendarArrowUp className="size-3 text-[var(--muted)]" />
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => scheduleTo(item.id, todayKey, t('common.today'))}
                    >
                      {t('inbox.scheduleToday')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => scheduleTo(item.id, tomorrowKey, t('common.tomorrow'))}
                    >
                      {t('inbox.scheduleTomorrow')}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}
