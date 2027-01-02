import { useSyncExternalStore } from 'react';

function createMediaQueryHook(query: string) {
  const listeners = new Set<() => void>();
  let activeMql: MediaQueryList | null = null;

  const notifyAll = () => {
    listeners.forEach((fn) => fn());
  };

  const subscribe = (listener: () => void): (() => void) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return () => {};
    }
    listeners.add(listener);
    if (!activeMql) {
      activeMql = window.matchMedia(query);
      activeMql.addEventListener?.('change', notifyAll);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && activeMql) {
        activeMql.removeEventListener?.('change', notifyAll);
        activeMql = null;
      }
    };
  };

  const getSnapshot = (): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  };

  const getServerSnapshot = (): boolean => false;

  return (): boolean => useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Tracks whether the viewport matches mobile (< 768px) using a single shared
 * matchMedia listener across the entire app.
 */
export const useIsMobile = createMediaQueryHook('(max-width: 767px)');

/**
 * Tracks whether the viewport matches XL desktop (>= 1280px) using a single
 * shared matchMedia listener across the entire app.
 */
export const useIsXL = createMediaQueryHook('(min-width: 1280px)');
