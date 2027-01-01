import { useCallback, useEffect, useRef } from 'react';
import { isIosStandalonePwa } from './pwa';

const MODAL_STATE_KEY = '__todayModal';

interface ModalEntry {
  id: string;
  onClose: () => void;
}

const modalStack: ModalEntry[] = [];
let popListenerAttached = false;
let suppressPopCount = 0;

// Ref-counted iOS touchmove scroll-bleed lock (never hides #root).
let scrollLockCount = 0;
let lockStartY = 0;
let scrollLockAttached = false;

function readModalStateId(state: unknown): string | null {
  if (state && typeof state === 'object' && MODAL_STATE_KEY in state) {
    const val = (state as Record<string, unknown>)[MODAL_STATE_KEY];
    return typeof val === 'string' ? val : null;
  }
  return null;
}

function stripModalState(state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== 'object') return null;
  const copy = { ...(state as Record<string, unknown>) };
  delete copy[MODAL_STATE_KEY];
  return copy;
}

function handlePopState() {
  if (suppressPopCount > 0) {
    suppressPopCount -= 1;
    return;
  }
  const top = modalStack.pop();
  if (top) {
    top.onClose();
  }
}

function ensurePopListener() {
  if (popListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handlePopState);
  popListenerAttached = true;
}

function findScrollableInsideModal(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    const slot = node.getAttribute('data-slot');
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    const canScroll =
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 1;
    if (canScroll) return node;
    if (slot === 'dialog-content' || slot === 'sheet-content') break;
    node = node.parentElement;
  }
  return null;
}

function onLockTouchStart(e: TouchEvent) {
  if (e.touches.length !== 1) return;
  lockStartY = e.touches[0]?.clientY ?? 0;
}

function onLockTouchMove(e: TouchEvent) {
  if (scrollLockCount <= 0 || e.touches.length !== 1) return;
  const scroller = findScrollableInsideModal(e.target);
  if (!scroller) {
    if (e.cancelable) e.preventDefault();
    return;
  }
  const currentY = e.touches[0]?.clientY ?? lockStartY;
  const dy = currentY - lockStartY;
  const atTop = scroller.scrollTop <= 0;
  const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
  if ((atTop && dy > 0) || (atBottom && dy < 0)) {
    if (e.cancelable) e.preventDefault();
  }
}

function retainScrollLock() {
  scrollLockCount += 1;
  if (scrollLockAttached || typeof document === 'undefined') return;
  document.addEventListener('touchstart', onLockTouchStart, { passive: true });
  document.addEventListener('touchmove', onLockTouchMove, { passive: false });
  scrollLockAttached = true;
}

function releaseScrollLock() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount > 0 || !scrollLockAttached || typeof document === 'undefined') return;
  document.removeEventListener('touchstart', onLockTouchStart);
  document.removeEventListener('touchmove', onLockTouchMove);
  scrollLockAttached = false;
}

export function isFinePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(pointer: fine)').matches;
}

export function resetModalHistoryForTest() {
  modalStack.length = 0;
  suppressPopCount = 0;
  scrollLockCount = 0;
}

/**
 * Integrates a drawer or dialog with Android/browser Back button history in LIFO order
 * and installs a lightweight non-passive iOS touchmove scroll-bleed guard while open.
 */
export function useModalHistory(open: boolean, onClose: () => void, idPrefix = 'modal') {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const activeIdRef = useRef<string | null>(null);
  const seqRef = useRef(0);

  const cleanupEntry = useCallback((mode: 'back' | 'replace') => {
    const id = activeIdRef.current;
    if (!id) return;
    activeIdRef.current = null;

    const idx = modalStack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      modalStack.splice(idx, 1);
      if (typeof window !== 'undefined' && readModalStateId(window.history.state) === id) {
        if (mode === 'back') {
          suppressPopCount += 1;
          window.history.back();
        } else {
          window.history.replaceState(stripModalState(window.history.state), '');
        }
      }
    }
  }, []);

  /**
   * Synchronously triggers onClose() first, then pops/cleans its history entry.
   * When `skipBack: true`, consumes the transient entry in place without calling `history.back()`
   * so callers can immediately `navigate(to, { replace: hadEntry })` with zero race condition.
   */
  const dismiss = useCallback(
    (options?: { skipBack?: boolean }): boolean => {
      const id = activeIdRef.current;
      const hadEntry = Boolean(id && modalStack.some((entry) => entry.id === id));
      onCloseRef.current();
      if (!id) return false;
      if (hadEntry) {
        cleanupEntry(options?.skipBack ? 'replace' : 'back');
      } else {
        activeIdRef.current = null;
      }
      return hadEntry;
    },
    [cleanupEntry],
  );

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const skipHistory = isIosStandalonePwa();
    if (!skipHistory) {
      ensurePopListener();
    }
    retainScrollLock();

    seqRef.current += 1;
    const modalId = `${idPrefix}-${seqRef.current}-${Date.now().toString(36)}`;
    activeIdRef.current = modalId;

    if (!skipHistory) {
      const currentState =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as Record<string, unknown>)
          : {};
      window.history.pushState({ ...currentState, [MODAL_STATE_KEY]: modalId }, '');

      modalStack.push({
        id: modalId,
        onClose: () => {
          if (activeIdRef.current === modalId) {
            activeIdRef.current = null;
          }
          onCloseRef.current();
        },
      });
    }

    return () => {
      releaseScrollLock();
      // Unmount / programmatic close fallback: replaceState never triggers accidental route back.
      cleanupEntry('replace');
    };
  }, [open, idPrefix, cleanupEntry]);

  return { dismiss };
}
