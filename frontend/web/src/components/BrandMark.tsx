import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from '@today/shared/brand';
import { cn } from '@/lib/utils';

export interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Unified monochrome silhouette BrandMark — Horizon Day.
 * Driven by `currentColor` (--fg) so light and dark themes stay crisp.
 */
export function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <span
      role="img"
      aria-label="Today"
      className={cn('inline-flex shrink-0 items-center justify-center text-[var(--fg)]', className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox={BRAND_MARK_VIEWBOX} fill="none" className="h-full w-full" aria-hidden="true">
        <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d={BRAND_MARK_PATH} />
      </svg>
    </span>
  );
}
