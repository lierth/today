import { useState, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import type { Group, Item } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useItemDialog } from '@/lib/itemDialog';
import { useItemActions, useRefreshLists } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import { isoDate } from '@/lib/schedule';
import { Button } from './ui/button';
import { ItemRow } from './ItemRow';
import { Panel } from './ui/panel';
import { cn } from '@/lib/utils';

export function ItemGroups({
  groups,
  upcoming = false,
  query,
  bulkMode = false,
  selectedIds = [],
  onToggleSelect,
  onEnterBulkWith,
  firstGroupAction,
}: {
  groups: Group[];
  upcoming?: boolean;
  query?: string;
  bulkMode?: boolean;
  selectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  onEnterBulkWith?: (id: string) => void;
  firstGroupAction?: ReactNode;
}) {
  const { t } = useI18n();
  const { openItem } = useItemDialog();
  const actions = useItemActions();
  const refresh = useRefreshLists();
  const [postponing, setPostponing] = useState(false);

  const postponeOverdue = async (openItems: Item[]) => {
    if (openItems.length === 0 || postponing) return;
    setPostponing(true);
    const todayKey = isoDate(new Date());
    try {
      await Promise.all(openItems.map((it) => api.patch(it.id, { date: todayKey })));
      await refresh();
      toast.success(t('itemGroups.carriedToast', { count: openItems.length }));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setPostponing(false);
    }
  };

  const isDoneGroup = (label: string) =>
    upcoming && (label.startsWith('已完成') || label.toLowerCase().startsWith('done'));
  const firstSectionIdx = groups.findIndex(
    ({ Label, Items }) => Boolean(Items?.length) && !isDoneGroup(Label),
  );

  return groups.map(({ Label, Items }, idx) => {
    if (!Items?.length) return null;
    const date = Items[0]?.date_local ?? '';
    const key = upcoming ? Label : date;
    const lower = Label.toLowerCase();
    const showDate =
      upcoming && Label !== '今天' && Label !== '明天' && lower !== 'today' && lower !== 'tomorrow';
    const isOverdue = Label === '已逾期' || lower === 'overdue';
    const openOverdue = isOverdue ? Items.filter((it) => it.status === 'open') : [];

    const list = (
      <Panel className="overflow-hidden">
        {Items.map((item) => {
          const checked = selectedIds.includes(item.id);
          return (
            <div
              key={item.id}
              className="flex items-center border-t border-[var(--line-2)] first:border-t-0"
              onClickCapture={(e) => {
                if ((e.metaKey || e.ctrlKey || e.shiftKey) && onEnterBulkWith && !bulkMode) {
                  e.preventDefault();
                  e.stopPropagation();
                  onEnterBulkWith(item.id);
                } else if (bulkMode && onToggleSelect && !(e.target instanceof HTMLButtonElement)) {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleSelect(item.id);
                }
              }}
            >
              {bulkMode && onToggleSelect && (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  aria-label={t('today.selectItemAria', { title: item.title })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSelect(item.id);
                  }}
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
                  {...actions(item, () =>
                    bulkMode && onToggleSelect ? onToggleSelect(item.id) : openItem(item.id),
                  )}
                  query={query}
                  trailing={showDate ? item.date_local.slice(5) : undefined}
                />
              </div>
            </div>
          );
        })}
      </Panel>
    );

    if (isDoneGroup(Label)) {
      return (
        <details key={key} className="group">
          <summary className="section-title mb-1.5 flex min-h-7 cursor-pointer list-none items-center gap-1 px-1 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 group-open:rotate-90" />
            {Label} · {Items.length}
          </summary>
          {list}
        </details>
      );
    }

    const showPostpone = isOverdue && openOverdue.length > 0;
    const showFirstAction = idx === firstSectionIdx && Boolean(firstGroupAction);

    return (
      <section key={key} className="cv-group flex flex-col gap-1.5">
        <div className="sticky top-[calc(var(--mobile-top-offset)+var(--plan-bar-h,0px))] z-10 flex items-center justify-between gap-2 bg-[var(--bg)] px-1 py-1 md:top-[calc(var(--desktop-top-offset)+var(--plan-bar-h,0px))]">
          <h2 className={cn('section-title', isOverdue && 'text-[var(--error)]')}>
            {!upcoming && date ? t('common.yearLabel', { year: date.slice(0, 4) }) : ''}
            {Label}
          </h2>
          {(showPostpone || showFirstAction) && (
            <div className="flex shrink-0 items-center gap-1.5">
              {showPostpone && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={postponing}
                  onClick={() => void postponeOverdue(openOverdue)}
                >
                  {t('itemGroups.carryAllToday')}
                </Button>
              )}
              {showFirstAction && firstGroupAction}
            </div>
          )}
        </div>
        {list}
      </section>
    );
  });
}
