import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { useIsMobile } from '@/lib/useSwipeDismiss';
import { haptic } from '@/lib/haptics';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export const PULL_THRESHOLD_PX = 40;
export const PULL_MAX_PX = 50;
export const PULL_REFRESH_HOLD_PX = 36;
export const MIN_REFRESH_SPIN_MS = 520;

export function runWithMinDuration<T>(task: Promise<T>, minMs = MIN_REFRESH_SPIN_MS): Promise<T> {
  return Promise.all([task, new Promise<void>((resolve) => window.setTimeout(resolve, minMs))]).then(
    ([result]) => result,
  );
}

/**
 * Mobile touch Pull-to-Refresh wrapper positioned tightly beneath the 44px frosted header.
 * Strictly clears inline transform after reset so inner fixed elements are never hijacked.
 */
export function PullToRefresh({
  onRefresh,
  disabled = false,
  children,
}: {
  onRefresh: () => Promise<unknown>;
  disabled?: boolean;
  children: ReactNode;
}) {
  const isMobile = useIsMobile();
  const { t } = useI18n();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const indicatorRef = useRef<HTMLDivElement | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<'idle' | 'pulling' | 'ready' | 'refreshing'>('idle');
  const pullYRef = useRef(0);
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const refreshingRef = useRef(false);
  const thresholdHapticRef = useRef(false);

  const clearInlineTransform = useCallback(() => {
    const el = contentRef.current;
    if (el) {
      el.style.transform = '';
      el.style.transition = '';
    }
    const ind = indicatorRef.current;
    if (ind) {
      ind.style.transform = '';
      ind.style.opacity = '';
      ind.style.transition = '';
    }
  }, []);

  const applyOffset = useCallback((y: number, animate: boolean) => {
    const el = contentRef.current;
    const ind = indicatorRef.current;
    const transition = animate ? 'transform 260ms var(--ease-out)' : 'none';
    if (el) {
      el.style.transition = transition;
      el.style.transform = y > 0 ? `translate3d(0, ${y}px, 0)` : '';
    }
    if (ind) {
      const ratio = Math.min(1, y / PULL_THRESHOLD_PX);
      const pillY = Math.round((y + 12 - 30) / 2);
      ind.style.transition = animate
        ? 'transform 260ms var(--ease-out), opacity 180ms ease'
        : 'none';
      ind.style.transform = y > 0 ? `translate3d(0, ${pillY}px, 0)` : '';
      ind.style.opacity = y > 0 ? String(Math.min(1, ratio * 1.1)) : '0';
    }
  }, []);

  const settleToZero = useCallback(() => {
    pullYRef.current = 0;
    const el = contentRef.current;
    const ind = indicatorRef.current;
    if (el) {
      el.style.transition = 'transform 240ms var(--ease-out)';
      el.style.transform = 'translate3d(0, 0, 0)';
    }
    if (ind) {
      ind.style.transition = 'transform 240ms var(--ease-out), opacity 180ms ease';
      ind.style.transform = 'translate3d(0, -34px, 0)';
      ind.style.opacity = '0';
    }
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      // Critical: fully strip translate3d(0,0,0) so inner position:fixed descendants are not hijacked.
      clearInlineTransform();
      setPhase('idle');
    }, 260);
  }, [clearInlineTransform]);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
      clearInlineTransform();
    },
    [clearInlineTransform],
  );

  const finishPull = useCallback(() => {
    if (!activeRef.current) {
      startYRef.current = null;
      startXRef.current = null;
      return;
    }
    activeRef.current = false;
    thresholdHapticRef.current = false;
    startYRef.current = null;
    startXRef.current = null;

    if (pullYRef.current >= PULL_THRESHOLD_PX && !refreshingRef.current) {
      refreshingRef.current = true;
      pullYRef.current = PULL_REFRESH_HOLD_PX;
      setPhase('refreshing');
      applyOffset(PULL_REFRESH_HOLD_PX, true);
      void runWithMinDuration(
        Promise.resolve().then(() => onRefresh()),
        MIN_REFRESH_SPIN_MS,
      ).finally(() => {
        refreshingRef.current = false;
        settleToZero();
      });
    } else {
      settleToZero();
    }
  }, [applyOffset, onRefresh, settleToZero]);

  // Bind touch listeners on document so blank viewport areas, side gutters, and short pages all pull smoothly.
  // Non-passive touchmove lets us suppress iOS rubber-band overscroll during an active pull.
  useEffect(() => {
    if (!isMobile || disabled) return;

    const onTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (window.scrollY > 1) return;
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [data-slot="dialog-content"], [data-slot="sheet-content"]',
        )
      ) {
        return;
      }
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(
          'input, textarea, select, [data-no-ptr], header, .mobile-bottom-bar, .mobile-fab, [data-slot="popover-content"], [data-slot="select-content"], [data-slot="dropdown-menu-content"]',
        )
      ) {
        return;
      }
      let cur: HTMLElement | null =
        target instanceof HTMLElement ? target : (target?.parentElement ?? null);
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const style = window.getComputedStyle(cur);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && cur.scrollTop > 1) {
          return;
        }
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && cur.scrollLeft > 1) {
          return;
        }
        cur = cur.parentElement;
      }
      startYRef.current = e.touches[0]?.clientY ?? null;
      startXRef.current = e.touches[0]?.clientX ?? null;
      activeRef.current = false;
      thresholdHapticRef.current = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (refreshingRef.current || startYRef.current === null || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dy = touch.clientY - startYRef.current;
      const dx = startXRef.current !== null ? touch.clientX - startXRef.current : 0;

      if (!activeRef.current) {
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 6) {
          startYRef.current = null;
          startXRef.current = null;
          return;
        }
        if (dy <= 6 || window.scrollY > 1) {
          if (dy < -4) {
            startYRef.current = null;
            startXRef.current = null;
          }
          return;
        }
        if (resetTimerRef.current !== null) {
          window.clearTimeout(resetTimerRef.current);
          resetTimerRef.current = null;
        }
        activeRef.current = true;
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const damped = Math.min(PULL_MAX_PX, Math.round(PULL_MAX_PX * (1 - Math.exp(-dy / 130))));
      pullYRef.current = damped;
      applyOffset(damped, false);
      const ready = damped >= PULL_THRESHOLD_PX;
      if (ready && !thresholdHapticRef.current) {
        thresholdHapticRef.current = true;
        haptic('light');
      } else if (!ready) {
        thresholdHapticRef.current = false;
      }
      setPhase(ready ? 'ready' : 'pulling');
    };

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', finishPull, { passive: true });
    document.addEventListener('touchcancel', finishPull, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', finishPull);
      document.removeEventListener('touchcancel', finishPull);
    };
  }, [isMobile, disabled, applyOffset, finishPull]);

  const label =
    phase === 'refreshing'
      ? t('pull.refreshing')
      : phase === 'ready'
        ? t('pull.ready')
        : t('pull.pulling');

  return (
    <div className="relative flex-1">
      {isMobile && (
        <div
          className="pointer-events-none fixed inset-x-0 z-20 flex justify-center"
          style={{
            top: 'var(--mobile-top-offset)',
          }}
        >
          <div
            ref={indicatorRef}
            aria-live="polite"
            aria-hidden={phase === 'idle'}
            className="flex h-[30px] items-center gap-1.5 text-[12px] font-medium text-[var(--muted)] opacity-0"
          >
            <RefreshCw
              className={cn(
                'size-3.5 text-[var(--accent)] transition-transform duration-150',
                phase === 'refreshing' && 'spinning',
                phase === 'ready' && 'rotate-180',
              )}
            />
            <span>{label}</span>
          </div>
        </div>
      )}
      <div ref={contentRef}>{children}</div>
    </div>
  );
}
