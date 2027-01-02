import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  /** Desktop semantic page title (`<h1>`). */
  title: string;
  /** Optional leading icon rendered next to the desktop heading. */
  icon?: ReactNode;
  /** Optional trailing toolbar/controls; takes full width on mobile. */
  actions?: ReactNode;
  /** Renders bottom divider rule on desktop (`md:border-b`). Defaults to true. */
  bordered?: boolean;
  className?: string;
}

/**
 * Standardized route header pairing a desktop `<h1>` with responsive actions.
 * Hides entirely on mobile when no `actions` are provided so mobile topbars never double up.
 */
export function PageHeader({
  title,
  icon,
  actions,
  bordered = true,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        'flex flex-wrap items-center justify-between gap-2.5',
        bordered && 'md:border-b md:border-[var(--line-strong)] md:pb-3',
        !actions && 'hidden md:flex',
        className,
      )}
    >
      <h1 className="page-title hidden items-center gap-2 md:flex">
        {icon && (
          <span
            aria-hidden="true"
            className="icon-well-emblem grid size-7 shrink-0 place-items-center rounded-[8px] border border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--accent)] [&_svg]:size-4 [&_svg]:stroke-[1.9]"
          >
            {icon}
          </span>
        )}
        {title}
      </h1>
      {actions && (
        <div className="flex w-full items-center justify-between gap-2 md:w-auto md:justify-end">
          {actions}
        </div>
      )}
    </header>
  );
}
