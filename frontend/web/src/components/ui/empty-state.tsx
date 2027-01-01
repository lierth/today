import type { ReactNode } from 'react';
import { Panel } from '@/components/ui/panel';
import { cn } from '@/lib/utils';

export type EmptyStateTone = 'accent' | 'warning' | 'q1' | 'neutral';

const TONE_BADGE_CLASSES: Record<EmptyStateTone, string> = {
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  warning: 'bg-[var(--warning-soft)] text-[var(--warn)]',
  q1: 'bg-[var(--q1-soft)] text-[var(--q1)]',
  neutral: 'bg-[var(--surface-2)] text-[var(--muted)]',
};

export interface EmptyStateProps {
  /** Leading icon element (e.g. a Lucide icon). */
  icon?: ReactNode;
  /** Optional semantic soft badge wrapper around the icon. */
  tone?: EmptyStateTone;
  /** Primary empty-state message. */
  title: string;
  /** Optional supporting guidance text. */
  description?: string;
  /** Optional primary call-to-action button/element. */
  action?: ReactNode;
  /** Uses tighter vertical padding (`py-10`) when true; default is `py-12`. */
  compact?: boolean;
  className?: string;
}

/**
 * Centered empty-state panel shared across list, board, and search routes.
 */
export function EmptyState({
  icon,
  tone,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <Panel
      className={cn(
        'flex flex-col items-center gap-2.5 px-5 text-center text-[var(--muted)]',
        compact ? 'py-10' : 'py-12',
        className,
      )}
    >
      {icon &&
        (tone ? (
          <span
            aria-hidden="true"
            className={cn('grid size-11 place-items-center rounded-2xl', TONE_BADGE_CLASSES[tone])}
          >
            {icon}
          </span>
        ) : (
          <span aria-hidden="true" className="inline-flex items-center opacity-45">
            {icon}
          </span>
        ))}
      <p className="text-[14px] font-semibold text-[var(--fg-2)]">{title}</p>
      {description && <p className="max-w-xs text-[12.5px] text-[var(--muted)]">{description}</p>}
      {action && <div className="mt-1">{action}</div>}
    </Panel>
  );
}
