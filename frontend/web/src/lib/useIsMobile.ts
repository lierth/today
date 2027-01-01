import { useSyncExternalStore } from 'react';

const MOBILE_QUERY = '(max-width: 767px)';

const listeners = new Set<() => void>();
let activeMql: MediaQueryList | null = null;

function notifyAll() {
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  listeners.add(listener);
  if (!activeMql) {
    activeMql = window.matchMedia(MOBILE_QUERY);
    activeMql.addEventListener?.('change', notifyAll);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && activeMql) {
      activeMql.removeEventListener?.('change', notifyAll);
      activeMql = null;
    }
  };
}

function getSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(MOBILE_QUERY).matches;
}

function getServerSnapshot(): boolean {
  return false;
}

/**
 * Tracks whether the viewport matches mobile (< 768px) using a single shared
 * matchMedia listener across the entire app.
 */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
