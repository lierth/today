import { tomorrow } from '@/lib/schedule';
import { useItemDialog } from '@/lib/itemDialog';
import { ChevronRight, CloudSun, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ItemList } from '@/components/ItemList';
import { Hint } from '@/components/Hint';
import { ProgressRing } from '@/components/ProgressRing';

import { Panel } from '@/components/ui/panel';
import { useCarry, useItemActions, useReorder, useToday } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Today: the date, the weather, the ring, one list. Everything the board
 * shows is here. The focus display collapses completed items and its capacity
 * varies with the current title, while this page keeps the full editable list.
 */
export function TodayPage() {
  const { openItem } = useItemDialog();
  const today = useToday();
  const actions = useItemActions();
  const carry = useCarry();
  const reorder = useReorder();

  const data = today.data;
  const items = data?.items ?? [];
  const carried = data?.carried ?? [];

  const movable = items.filter((item) => item.status !== 'cancelled');

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="page-title">
            {data ? (
              <>
                {data.day.label}{' '}
                <span className="ml-1 text-[13px] font-medium text-ctl-fg">{data.day.weekday}</span>
              </>
            ) : (
              '今天'
            )}
          </h1>
          {(data?.day.lunar || data?.weather) && (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ctl-fg">
              {data.day.lunar}
              {data.weather && (
                <span className="flex items-center gap-1 wrap-anywhere">
                  <CloudSun className="size-3.5 shrink-0" />
                  {data.weather}
                </span>
              )}
            </p>
          )}
        </div>
        {data && data.total > 0 && <ProgressRing done={data.done} total={data.total} />}
        <Hint label="刷新">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="刷新"
            onClick={() => void today.refetch()}
            disabled={today.isFetching}
          >
            <RefreshCw className={cn('size-3.5', today.isFetching && 'spinning')} />
          </Button>
        </Hint>
      </header>

      {today.error && <p role="alert">{today.error.message}</p>}
      {carried.length > 0 ? (
        <details className="group rounded-xl border bg-card px-3.5">
          <summary className="flex min-h-12 list-none items-center gap-2 text-[12.5px] text-ctl-fg">
            <ChevronRight className="size-3.5 group-open:rotate-90" />
            <span className="flex-1">之前还有 {carried.length} 项没完成</span>
            <Button
              variant="ghost"
              size="sm"
              className="text-[11.5px]"
              onClick={(e) => {
                e.preventDefault();
                carry.mutate({ ids: [], all: true });
              }}
              disabled={carry.isPending}
            >
              全部移到今天
            </Button>
          </summary>
          <ul className="border-t border-[var(--line-2)]">
            {carried.map((item) => (
              <li
                key={item.id}
                className="flex min-h-12 items-center gap-2 border-t border-[var(--line-2)] text-[12px] first:border-0"
              >
                <button
                  className="min-h-10 min-w-0 flex-1 truncate text-left"
                  data-open-item={item.id}
                  onClick={() => openItem(item.id)}
                >
                  {item.title}
                </button>
                <span className="shrink-0 text-[11px] text-ctl-fg">{item.day_label}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-[11.5px]"
                  onClick={() => carry.mutate({ ids: [item.id] })}
                  disabled={carry.isPending}
                >
                  移到今天
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {(today.isPending || data) && (
        <Panel className="overflow-hidden" role="region" aria-label="今天的事项">
          {today.isPending ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          ) : movable.length === 0 ? (
            <p className="py-12 text-center text-muted-foreground">今天还没有事项</p>
          ) : (
            <ItemList
              items={movable}
              onReorder={(ids) => reorder.mutate(ids)}
              render={(item) =>
                actions(item, () => openItem(item.id), data && tomorrow(data.day.key))
              }
            />
          )}
        </Panel>
      )}
    </div>
  );
}
