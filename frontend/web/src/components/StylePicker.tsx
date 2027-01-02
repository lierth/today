import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { AppearanceMode } from '@today/shared/styles';
import { useTheme } from '@/lib/theme';
import { translate, useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const APPEARANCE_OPTIONS: { value: AppearanceMode; label: string }[] = [
  { value: 'system', get label() { return translate('common.themeSystem'); } },
  { value: 'light', get label() { return translate('common.themeLight'); } },
  { value: 'dark', get label() { return translate('common.themeDark'); } },
];

/**
 * Quiet one-tap light/dark toggle icon button with 1050ms water ripple.
 */
export function ThemeToggleButton({ className }: { className?: string }) {
  const { t } = useI18n();
  const { isDark, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      aria-label={isDark ? t('stylePicker.toLight') : t('stylePicker.toDark')}
      onClick={(e) => void toggleTheme(e)}
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--ctl-fg)] transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:bg-[var(--pill)] hover:text-[var(--fg)] active:scale-[0.92] md:size-7',
        className,
      )}
    >
      {isDark ? (
        <Sun
          key="sun"
          fill="color-mix(in srgb, currentColor 18%, transparent)"
          className="theme-icon-enter size-[20px] md:size-4"
        />
      ) : (
        <Moon
          key="moon"
          fill="color-mix(in srgb, currentColor 18%, transparent)"
          className="theme-icon-enter size-[20px] md:size-4"
        />
      )}
    </button>
  );
}

/**
 * 3-state appearance segmented control (system / light / dark) with GPU-sliding thumb
 * and click-anchored 1050ms water ripple.
 */
export function AppearanceSegmentedControl({
  className,
  fullWidth = false,
}: {
  className?: string;
  fullWidth?: boolean;
}) {
  const { mode, setMode } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });
  const [animate, setAnimate] = useState(false);

  const measure = () => {
    const container = containerRef.current;
    const btn = btnRefs.current[mode];
    if (!container || !btn) return;
    setIndicator({
      x: btn.offsetLeft,
      w: btn.offsetWidth,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    measure();
  }, [mode]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setAnimate(true));
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [mode]);

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={translate('common.appearance')}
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
      {APPEARANCE_OPTIONS.map((opt) => {
        const active = opt.value === mode;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={(e) => void setMode(opt.value, e)}
            className={cn(
              'relative z-10 inline-flex min-h-[30px] items-center justify-center rounded-[8px] px-3 text-[13px] whitespace-nowrap transition-colors md:min-h-[26px] md:rounded-[6px] md:px-2.5 md:text-[12px]',
              fullWidth && 'flex-1',
              active
                ? 'font-semibold text-[var(--fg)]'
                : 'font-medium text-[var(--muted)] hover:text-[var(--fg)]',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
