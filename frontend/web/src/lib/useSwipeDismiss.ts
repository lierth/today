import { useCallback, useEffect, useRef, useState } from 'react';

export { useIsMobile } from './useIsMobile';

function findScrollParent(
  el: EventTarget | null,
  boundary: HTMLElement | null,
): HTMLElement | null {
  let node = el instanceof HTMLElement ? el : null;
  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export interface UseSwipeDismissOptions {
  enabled?: boolean;
  threshold?: number;
  velocityThreshold?: number;
  onDismiss: () => void;
}

/**
 * Native bottom-sheet pull-to-dismiss touch gesture.
 * Engages from the grabber bar or when the inner scroll container is at scrollTop <= 0.
 */
export function useSwipeDismiss({
  enabled = true,
  threshold = 84,
  velocityThreshold = 0.55,
  onDismiss,
}: UseSwipeDismissOptions) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLElement | null>(null);
  const [offsetY, setOffsetY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const stateRef = useRef<{
    active: boolean;
    locked: 'vertical' | 'none';
    startX: number;
    startY: number;
    startTime: number;
    lastDy: number;
    fromGrabber: boolean;
  }>({
    active: false,
    locked: 'none',
    startX: 0,
    startY: 0,
    startTime: 0,
    lastDy: 0,
    fromGrabber: false,
  });

  const resetOverlay = useCallback(() => {
    const overlay = overlayRef.current;
    if (overlay) {
      overlay.style.opacity = '';
      overlay.style.transition = '';
    }
  }, []);

  const onTouchStart = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (!enabled || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const fromGrabber = Boolean(target?.closest('[data-sheet-grabber]'));
      if (!fromGrabber) {
        const scroller = findScrollParent(target, sheetRef.current);
        if (scroller && scroller.scrollTop > 0) return;
      }
      stateRef.current = {
        active: true,
        locked: fromGrabber ? 'vertical' : 'none',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        lastDy: 0,
        fromGrabber,
      };
    },
    [enabled],
  );

  const onTouchMove = useCallback((e: React.TouchEvent<HTMLElement>) => {
    const st = stateRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;

    if (st.locked === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      // Only lock downward pulls; let upward scroll and horizontal gestures proceed naturally.
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
        st.active = false;
        return;
      }
      st.locked = 'vertical';
      setDragging(true);
    }

    const clamped = Math.max(0, dy);
    st.lastDy = clamped;
    setOffsetY(clamped);

    const overlay = overlayRef.current;
    if (overlay) {
      overlay.style.transition = 'none';
      overlay.style.opacity = String(Math.max(0.25, 1 - clamped / 360));
    }
  }, []);

  const finishGesture = useCallback(() => {
    const st = stateRef.current;
    if (!st.active) return;
    st.active = false;
    const dy = st.lastDy;
    const dt = Math.max(1, Date.now() - st.startTime);
    const velocity = dy / dt;
    setDragging(false);

    if (dy >= threshold || (dy >= 28 && velocity >= velocityThreshold)) {
      resetOverlay();
      setOffsetY(0);
      onDismiss();
    } else {
      const overlay = overlayRef.current;
      if (overlay) {
        overlay.style.transition = 'opacity 260ms var(--ease-out)';
        overlay.style.opacity = '';
      }
      setOffsetY(0);
    }
    st.lastDy = 0;
    st.locked = 'none';
  }, [onDismiss, resetOverlay, threshold, velocityThreshold]);

  useEffect(() => resetOverlay, [resetOverlay]);

  return {
    sheetRef,
    overlayRef,
    offsetY,
    dragging,
    style:
      offsetY > 0 || dragging
        ? ({
            transform: `translate3d(0, ${offsetY}px, 0)`,
            transition: dragging ? 'none' : 'transform 260ms var(--ease-out)',
          } as React.CSSProperties)
        : undefined,
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd: finishGesture,
      onTouchCancel: finishGesture,
    },
  };
}
