import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { haptic } from '@/lib/haptics';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

/**
 * Tactile segmented tabs with a GPU-sliding ink indicator (translate3d + width),
 * roving keyboard navigation, and ResizeObserver tracking for sidebar collapses.
 */
export function SegmentedTabs<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
  fullWidth = false,
}: {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  fullWidth?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });
  const [animate, setAnimate] = useState(false);

  const measure = useCallback(() => {
    const container = containerRef.current;
    const btn = btnRefs.current[value];
    if (!container || !btn) return;
    setIndicator({
      x: btn.offsetLeft,
      w: btn.offsetWidth,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setAnimate(true));
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function' && containerRef.current) {
      ro = new ResizeObserver(() => measure());
      ro.observe(containerRef.current);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [measure, options.length]);

  const selectOption = (next: T, focusBtn = false) => {
    if (next !== value) {
      haptic('light');
      onChange(next);
    }
    if (focusBtn) {
      btnRefs.current[next]?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (options.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % options.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = options.length - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const nextOpt = options[nextIdx];
    if (nextOpt) selectOption(nextOpt.value, true);
  };

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex min-h-9 items-center rounded-[10px] border border-[var(--line)] bg-[var(--pill)] p-[2px] select-none md:min-h-0 md:rounded-[8px]',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {indicator.ready && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-[2px] bottom-[2px] left-0 rounded-[8px] bg-[var(--thumb)] shadow-[var(--shadow-thumb)] md:rounded-[6px]',
            animate && 'transition-[transform,width] duration-[300ms] ease-[var(--ease-out)]',
          )}
          style={{
            width: indicator.w,
            transform: `translate3d(${indicator.x}px, 0, 0)`,
          }}
        />
      )}
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el;
            }}
            type="button"
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            onClick={() => selectOption(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              'relative z-10 inline-flex min-h-[30px] items-center justify-center gap-1.5 rounded-[8px] px-3.5 text-[13px] whitespace-nowrap transition-colors md:min-h-[26px] md:rounded-[6px] md:px-3 md:text-[12.5px]',
              fullWidth && 'flex-1',
              active
                ? 'font-semibold text-[var(--fg)]'
                : 'font-medium text-[var(--muted)] hover:text-[var(--fg)]',
            )}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={cn(
                  'tabular-nums text-[11px]',
                  active ? 'opacity-80' : 'text-[var(--muted)]',
                )}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
