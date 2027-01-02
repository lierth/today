import { useEffect, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { haptic } from './haptics';

const EDGE_WIDTH_PX = 32;
const BACK_DISTANCE_PX = 72;
const FLICK_DISTANCE_PX = 44;
const FLICK_VELOCITY = 0.35;

/**
 * Enables native-feeling left-edge swipe-back on mobile subpages.
 * Strictly listens inside 0-32px so it never conflicts with ItemRow swipes.
 * Writes transform directly via ref (zero React re-renders during drag).
 */
export function useEdgeBackSwipe(
  targetRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  onBack: (() => void) | undefined,
): void {
  useEffect(() => {
    if (!enabled || !onBack || typeof document === 'undefined') return;

    let active = false;
    let axis: 'none' | 'x' | 'y' = 'none';
    let startX = 0;
    let startY = 0;
    let startTs = 0;
    let lastDx = 0;
    let crossed = false;
    let resetTimer: number | null = null;

    const clearInline = () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
      const el = targetRef.current;
      if (el) {
        el.style.transform = '';
        el.style.transition = '';
        el.style.willChange = '';
      }
    };

    const resetSmooth = () => {
      const el = targetRef.current;
      if (!el) return;
      el.style.transition = 'transform 220ms var(--ease-out)';
      el.style.transform = 'translate3d(0, 0, 0)';
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        resetTimer = null;
        clearInline();
      }, 240);
    };

    const abortWithoutBack = () => {
      if (!active && lastDx === 0) return;
      active = false;
      axis = 'none';
      lastDx = 0;
      crossed = false;
      clearInline();
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch || touch.clientX > EDGE_WIDTH_PX) return;

      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [data-slot="dialog-content"], [data-slot="sheet-content"], [data-slot="popover-content"]',
        )
      ) {
        return;
      }

      const target = e.target instanceof Element ? e.target : null;
      let cur: HTMLElement | null =
        target instanceof HTMLElement ? target : (target?.parentElement ?? null);
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const style = window.getComputedStyle(cur);
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && cur.scrollLeft > 1) {
          return;
        }
        cur = cur.parentElement;
      }

      active = true;
      axis = 'none';
      startX = touch.clientX;
      startY = touch.clientY;
      startTs = Date.now();
      lastDx = 0;
      crossed = false;
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
      if (
        e.cancelable &&
        !target?.closest(
          'button, a, input, textarea, select, label, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"]',
        )
      ) {
        e.preventDefault();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (axis === 'none') {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          axis = 'x';
          const el = targetRef.current;
          if (el) {
            el.style.transition = 'none';
            el.style.willChange = 'transform';
          }
        } else {
          axis = 'y';
          active = false;
          return;
        }
      }

      if (e.cancelable) e.preventDefault();
      const clamped = Math.max(0, dx);
      lastDx = clamped;
      const el = targetRef.current;
      if (el) {
        el.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
      }
      if (clamped >= BACK_DISTANCE_PX && !crossed) {
        crossed = true;
        haptic('light');
      } else if (clamped < BACK_DISTANCE_PX) {
        crossed = false;
      }
    };

    const onTouchEnd = () => {
      if (!active) return;
      const finalDx = lastDx;
      const elapsed = Math.max(1, Date.now() - startTs);
      const velocity = finalDx / elapsed;
      const wasHorizontal = axis === 'x';
      active = false;
      axis = 'none';
      lastDx = 0;
      crossed = false;

      if (!wasHorizontal) return;
      if (finalDx >= BACK_DISTANCE_PX || (finalDx >= FLICK_DISTANCE_PX && velocity >= FLICK_VELOCITY)) {
        flushSync(() => {
          onBack();
        });
        clearInline();
        return;
      }
      resetSmooth();
    };

    const onVisibility = () => {
      if (document.hidden) abortWithoutBack();
    };

    document.addEventListener('touchstart', onTouchStart, { passive: false });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', abortWithoutBack, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', abortWithoutBack);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInline();
    };
  }, [targetRef, enabled, onBack]);
}
