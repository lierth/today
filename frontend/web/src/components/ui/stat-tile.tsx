import * as React from 'react';
import { Panel } from './panel';
import { cn } from '@/lib/utils';

export interface StatTileProps {
  label: React.ReactNode;
  value?: React.ReactNode;
  suffix?: React.ReactNode;
  sub?: React.ReactNode;
  /** 'panel' = bordered Panel card, 'inset' = surface-2 tile, 'plain' = flat cell inside a shared Panel */
  variant?: 'panel' | 'inset' | 'plain';
  /** 'start' renders label above value; 'center' renders value above label for KPI strips */
  layout?: 'start' | 'center';
  valueClassName?: string;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Compact numeric KPI tile using mono tabular numerals across Today views.
 */
export function StatTile({
  label,
  value,
  suffix,
  sub,
  variant = 'panel',
  layout = 'start',
  valueClassName,
  className,
  children,
}: StatTileProps) {
  const isCenter = layout === 'center';

  const labelEl = (
    <div
      className={cn(
        'text-[11px] text-[var(--muted)]',
        !isCenter && 'font-medium',
        isCenter && 'mt-0.5',
      )}
    >
      {label}
    </div>
  );

  const bodyEl =
    children !== undefined ? (
      children
    ) : (
      <div
        className={cn(
          !isCenter && (variant === 'inset' ? 'mt-0.5' : 'mt-1'),
          sub !== undefined && 'flex flex-wrap items-baseline gap-x-2 gap-y-0.5',
        )}
      >
        <span
          className={cn(
            'font-mono text-[20px] font-bold tabular-nums text-[var(--fg)]',
            variant === 'inset' ? 'leading-tight' : 'tracking-[-0.02em]',
            valueClassName,
          )}
        >
          {value}
          {suffix !== undefined && suffix !== null && (
            <span className="ml-0.5 text-[11px] font-normal text-[var(--muted)]">{suffix}</span>
          )}
        </span>
        {sub !== undefined && sub !== null && (
          <span className="text-[11px] tabular-nums text-[var(--muted)]">{sub}</span>
        )}
      </div>
    );

  const content = isCenter ? (
    <>
      {bodyEl}
      {labelEl}
    </>
  ) : (
    <>
      {labelEl}
      {bodyEl}
    </>
  );

  if (variant === 'panel') {
    return <Panel className={cn('p-3.5', className)}>{content}</Panel>;
  }

  if (variant === 'inset') {
    return (
      <div className={cn('rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5', className)}>
        {content}
      </div>
    );
  }

  return <div className={cn(className)}>{content}</div>;
}
