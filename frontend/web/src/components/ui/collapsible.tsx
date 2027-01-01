import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface CollapsibleProps {
  open: boolean;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

/**
 * Shared CSS grid-template-rows expand/collapse container with proper `inert` and `aria-hidden`
 * management so collapsed content stays unfocusable.
 */
export function Collapsible({ open, children, className, contentClassName }: CollapsibleProps) {
  return (
    <div
      className={cn('expand-collapse', className)}
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open || undefined}
      inert={!open}
    >
      <div className={contentClassName}>{children}</div>
    </div>
  );
}
