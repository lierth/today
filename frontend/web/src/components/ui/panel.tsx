import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

/** Theme-adaptive surface card driven by html[data-style] tokens. */
export function Panel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('ui-panel', className)} {...props} />;
}
