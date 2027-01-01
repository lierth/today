import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';
import { translate } from '@/lib/i18n';

/**
 * Shimmer skeleton placeholder matching the final element footprint so
 * nothing jumps when data arrives. Respects prefers-reduced-motion.
 */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div role="presentation" aria-hidden className={cn('ui-skeleton', className)} {...props} />
  );
}

/** Realistic ItemRow stack skeleton (tick box + title + meta + trailing time pill). */
export function TaskListSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  const widths = ['w-3/5', 'w-1/2', 'w-2/3', 'w-5/12', 'w-7/12'];
  return (
    <div
      role="status"
      aria-label={translate('skeleton.loadingItems')}
      className={cn(
        'ui-panel divide-y divide-[var(--line-2)] overflow-hidden bg-[var(--surface)]',
        className,
      )}
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex min-h-12 items-center gap-3 px-3.5 py-2.5">
          <Skeleton className="size-[19px] shrink-0 rounded-[5px]" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn('h-3.5', widths[i % widths.length])} />
            <div className="flex items-center gap-2">
              <Skeleton className="h-2.5 w-12 rounded-full" />
              <Skeleton className="h-2.5 w-16 rounded-full" />
            </div>
          </div>
          <Skeleton className="h-5 w-12 shrink-0 rounded-[4px]" />
        </div>
      ))}
    </div>
  );
}

/** Generic card list row skeleton (Categories, Trash, backups, etc.). */
export function CardListSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  const widths = ['w-2/5', 'w-1/2', 'w-1/3', 'w-3/5'];
  return (
    <div
      role="status"
      aria-label={translate('skeleton.loadingList')}
      className={cn('divide-y divide-[var(--line-2)]', className)}
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn('h-3.5', widths[i % widths.length])} />
            <Skeleton className="h-2.5 w-24 rounded-full" />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Skeleton className="h-7 w-12 rounded-[6px]" />
            <Skeleton className="size-7 rounded-[6px]" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Settings section skeleton (label + description left, switch/control right). */
export function SettingsSectionSkeleton({
  rows = 4,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label={translate('skeleton.loadingSettings')}
      className={cn(
        'ui-panel divide-y divide-[var(--line-2)] overflow-hidden bg-[var(--surface)]',
        className,
      )}
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex min-h-14 items-center justify-between gap-4 px-3.5 py-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn('h-3.5', i % 2 === 0 ? 'w-28' : 'w-36')} />
            <Skeleton className={cn('h-2.5', i % 2 === 0 ? 'w-48' : 'w-40')} />
          </div>
          <Skeleton className={cn('shrink-0', i % 2 === 0 ? 'h-5 w-9 rounded-full' : 'h-8 w-28')} />
        </div>
      ))}
    </div>
  );
}
