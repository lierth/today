import type { ReactNode } from 'react';
import { Panel } from '@/components/ui/panel';
import { cn } from '@/lib/utils';

export type EmptyStateTone = 'accent' | 'warning' | 'q1' | 'neutral';

const TONE_BADGE_CLASSES: Record<EmptyStateTone, string> = {
  accent:
    'border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]',
  warning:
    'border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[var(--warning-soft)] text-[var(--warn)]',
  q1: 'border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[var(--q1-soft)] text-[var(--q1)]',
  neutral: 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--fg-2)]',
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
      {icon && (
        <span
          aria-hidden="true"
          className={cn(
            'icon-well-emblem grid size-12 place-items-center rounded-[14px] border [&_svg]:size-5',
            TONE_BADGE_CLASSES[tone ?? 'neutral'],
          )}
        >
          {icon}
        </span>
      )}
      <p className="text-[14px] font-semibold text-[var(--fg-2)]">{title}</p>
      {description && <p className="max-w-xs text-[12.5px] text-[var(--muted)]">{description}</p>}
      {action && <div className="mt-1">{action}</div>}
    </Panel>
  );
}
