import { Check, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Item } from '@today/shared';
import {
  effectivePriority,
  itemQuadrant,
  PRIORITY_BORDER_VAR,
  QUADRANT_META,
} from '@/lib/priority';
import { haptic } from '@/lib/haptics';
import { burstCheckSpark } from '@/lib/overdrive';
import { useI18n } from '@/lib/i18n';

export function Tick({
  item,
  onToggle,
  size = 19,
  busy,
  className,
}: {
  item: Pick<Item, 'id' | 'status'> & {
    title?: string;
    priority?: Item['priority'];
    urgent?: boolean;
    important?: boolean;
  };
  onToggle: (done: boolean) => void;
  size?: number;
  busy?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const done = item.status === 'done';
  const quad = itemQuadrant(item);
  const stampColor = QUADRANT_META[quad].colorVar;
  const pri = effectivePriority(item);
  const uncheckedBorder = PRIORITY_BORDER_VAR[pri] ?? 'var(--line-strong)';

  return (
    <button
      type="button"
      role="checkbox"
      data-quad={quad}
      data-priority={pri}
      aria-checked={done}
      aria-label={
        item.title
          ? t(done ? 'tick.markUndoneItem' : 'tick.markDoneItem', { title: item.title })
          : t(done ? 'tick.markUndone' : 'tick.markDone')
      }
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (!done) {
          haptic('success');
          burstCheckSpark(e.currentTarget);
        }
        onToggle(!done);
      }}
      className={cn(
        'tick-chamfer relative grid shrink-0 place-items-center border-[1.5px] transition-[color,background-color,border-color,transform] duration-[220ms] ease-[var(--ease-out)] active:scale-90 after:absolute after:-inset-2',
        busy
          ? 'border-[var(--line-strong)] bg-transparent text-[var(--muted)] opacity-60'
          : done
            ? 'tick-pop border-transparent text-[var(--accent-fg)]'
            : 'bg-transparent text-transparent hover:bg-[var(--surface-2)]',
        className,
      )}
      style={{
        width: size,
        height: size,
        borderColor: done ? stampColor : uncheckedBorder,
        backgroundColor: done ? stampColor : 'transparent',
      }}
    >
      {busy ? (
        <Loader2 className="size-3 spinning" />
      ) : done ? (
        <Check className="tick-check-draw size-3 stroke-[2.7]" />
      ) : null}
    </button>
  );
}
