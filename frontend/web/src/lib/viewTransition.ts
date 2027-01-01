import { flushSync } from 'react-dom';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface ViewTransitionLike {
  finished: Promise<unknown>;
  skipTransition?: () => void;
}

interface ViewTransitionDocument {
  hidden: boolean;
  documentElement: HTMLElement;
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
}

let activeVt: ViewTransitionLike | null = null;

/**
 * Runs a state/route update inside the native View Transitions API when supported and safe.
 * Skips transition during reduced-motion, background tabs, or active theme ripples.
 */
export function runViewTransition(update: () => void, kind: 'route' = 'route'): boolean {
  if (typeof document === 'undefined') {
    update();
    return false;
  }
  const doc = document as unknown as ViewTransitionDocument;
  if (
    prefersReducedMotion() ||
    typeof doc.startViewTransition !== 'function' ||
    doc.hidden ||
    doc.documentElement.classList.contains('theme-rippling')
  ) {
    update();
    return false;
  }

  activeVt?.skipTransition?.();
  doc.documentElement.dataset['vt'] = kind;
  try {
    const vt = doc.startViewTransition(() => {
      flushSync(update);
    });
    activeVt = vt;
    void vt.finished
      .catch(() => {
        // Ignore AbortError when another transition interrupts the current one.
      })
      .finally(() => {
        if (activeVt === vt) {
          activeVt = null;
          if (doc.documentElement.dataset['vt'] === kind) {
            delete doc.documentElement.dataset['vt'];
          }
        }
      });
    return true;
  } catch {
    activeVt = null;
    delete doc.documentElement.dataset['vt'];
    update();
    return false;
  }
}
