import { Check, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Item } from '@today/shared';

export function Tick({
  item,
  onToggle,
  size = 20,
  busy,
  className,
}: {
  item: Pick<Item, 'id' | 'status'> & { title?: string };
  onToggle: (done: boolean) => void;
  size?: number;
  busy?: boolean;
  className?: string;
}) {
  const done = item.status === 'done';
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      // The name is part of the label: read on its own, "标为完成" says
      // nothing about which row is about to change.
      aria-label={
        item.title
          ? `${done ? '标为未完成' : '标为完成'}：${item.title}`
          : done
            ? '标为未完成'
            : '标为完成'
      }
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!done);
      }}
      className={cn(
        'relative grid shrink-0 place-items-center rounded-full border transition-colors after:absolute after:-inset-1.5 after:rounded-full',
        busy
          ? 'border-[var(--line)] bg-transparent text-[var(--ctl-fg)]'
          : done
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-[var(--muted)] bg-transparent text-transparent hover:border-[var(--fg)]',
        busy && 'opacity-60',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {busy ? (
        <Loader2 className="size-3 spinning" />
      ) : done ? (
        <Check className="size-3.5" />
      ) : null}
    </button>
  );
}
