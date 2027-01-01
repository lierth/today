import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface InlineAlertProps {
  children: ReactNode;
  /** `banner` for section/page errors; `inline` for compact form/dialog errors. */
  variant?: 'banner' | 'inline';
  className?: string;
}

/**
 * Accessible error message component (`role="alert"`) for pages and inline forms.
 */
export function InlineAlert({ children, variant = 'banner', className }: InlineAlertProps) {
  if (variant === 'inline') {
    return (
      <p
        role="alert"
        className={cn('flex items-center gap-1.5 text-[12px] text-[var(--error)]', className)}
      >
        <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{children}</span>
      </p>
    );
  }

  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--error)_28%,transparent)] bg-[var(--error-soft)] px-3 py-2.5 text-[13px] text-[var(--error)]',
        className,
      )}
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}
