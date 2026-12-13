import { useQuery } from '@tanstack/react-query';
import { itemClock } from '@/lib/schedule';
import { api } from '@/lib/api';
import { Ellipsis, Pin, PinOff, Repeat, Sunrise, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Tick } from './Tick';
import type { Item } from '@today/shared';

export interface ItemRowProps {
  item: Item;
  onToggle: (done: boolean) => void;
  onOpen: () => void;
  onPin: () => void;
  onMoveTomorrow?: () => void;
  onDelete: () => void;
  busy?: boolean;
  dragHandle?: React.ReactNode;
  /** The spare date at the end of a row in a day that is not its own. */
  trailing?: string;
  query?: string;
}

export function ItemRow({
  item,
  onToggle,
  onOpen,
  onPin,
  onMoveTomorrow,
  onDelete,
  busy,
  dragHandle,
  trailing,
  query,
}: ItemRowProps) {
  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: api.categories,
    enabled: Boolean(item.category_id),
  });
  const category = categories.data?.find((c) => c.id === item.category_id);
  const note = item.description ?? '';
  const index = query ? note.toLowerCase().indexOf(query.toLowerCase()) : -1;
  const done = item.status === 'done';
  const time = itemClock(item);
  return (
    <div
      className={cn(
        'group flex min-h-12 items-center gap-2.5 border-[var(--line-2)] hover:bg-[var(--card-2)]',
        dragHandle ? 'pl-1 pr-2' : 'border-t pr-3 pl-3.5 first:border-t-0',
      )}
      data-item={item.id}
    >
      {dragHandle}
      {item.status === 'cancelled' ? (
        <X role="img" aria-label="已取消" className="size-5 shrink-0 text-ctl-fg" />
      ) : (
        <Tick item={item} onToggle={onToggle} busy={busy} />
      )}
      <button
        type="button"
        data-open-item={item.id}
        aria-label={`打开 ${item.title}`}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 text-left focus-visible:-outline-offset-2"
        onClick={onOpen}
      >
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'line-clamp-2 text-[14px] font-medium tracking-[-.005em] wrap-anywhere select-text md:text-[13px]',
              done && 'text-muted-foreground line-through',
            )}
          >
            {item.title}
          </span>
          {index >= 0 && query && (
            <span className="mt-0.5 block truncate text-[11.5px] text-ctl-fg">
              {index > 8 && '…'}
              {note.slice(Math.max(0, index - 8), index)}
              <mark className="rounded-sm bg-[var(--accent-soft)] text-primary">
                {note.slice(index, index + query.length)}
              </mark>
              {note.slice(index + query.length, index + query.length + 50)}
            </span>
          )}
          {category && (
            <span className="mt-0.5 block truncate text-[11.5px] text-ctl-fg" title={category.name}>
              {category.name}
            </span>
          )}
        </span>
        {item.pinned && <Pin className="size-3.5 shrink-0 text-ctl-fg" aria-label="已置顶" />}
        {(item.rrule || item.series_id) && (
          <Repeat className="size-3.5 shrink-0 text-ctl-fg" aria-label="重复事项" />
        )}
        {(time || trailing) && (
          <span className="shrink-0 text-right text-[11.5px] text-ctl-fg select-text">
            {time}
            {trailing && <span className="block">{trailing}</span>}
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`更多操作：${item.title}`}>
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <DropdownMenuItem onSelect={onPin}>
            {item.pinned ? <PinOff /> : <Pin />}
            {item.pinned ? '取消置顶' : '置顶'}
          </DropdownMenuItem>
          {onMoveTomorrow && (
            <DropdownMenuItem onSelect={onMoveTomorrow}>
              <Sunrise /> 移到明天
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            <Trash2 /> 删除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
