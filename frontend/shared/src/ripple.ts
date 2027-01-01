/**
 * Cross-engine 1050ms DOM dual-layer circular water ripple engine shared by
 * Web & Mac Desktop (WKWebView / Safari / Chromium).
 *
 * Instead of relying on WAAPI `::view-transition-new(root)` (which silently
 * drops frames in macOS WKWebView NSPopover/window contexts), we clone the live
 * app root into a fixed underlay pinned with the previous theme's tokens and
 * backgrounds, apply the new theme immediately to `<html>`, then expand the
 * real app root outward from the click point via `clip-path` plus a subtle
 * concentric accent ring so every switch is unmistakably fluid and visible.
 */

export type ThemeRippleOrigin =
  | { x: number; y: number }
  | { clientX?: number; clientY?: number; currentTarget?: EventTarget | null }
  | MouseEvent
  | HTMLElement
  | null
  | undefined;

export const THEME_RIPPLE_DURATION = 1050;
const RIPPLE_EASING = 'cubic-bezier(0.36, 0.66, 0.24, 1)';

interface ActiveRipple {
  seq: number;
  cleanup: () => void;
}

let activeTransitionSeq = 0;
let activeRipple: ActiveRipple | null = null;

function resolvePoint(origin: ThemeRippleOrigin): { x: number; y: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const fallback = { x: vw / 2, y: vh / 2 };
  if (!origin) return fallback;

  if (
    'x' in origin &&
    'y' in origin &&
    typeof origin.x === 'number' &&
    typeof origin.y === 'number'
  ) {
    return { x: origin.x, y: origin.y };
  }

  if (
    typeof (origin as { clientX?: number }).clientX === 'number' &&
    typeof (origin as { clientY?: number }).clientY === 'number'
  ) {
    const cx = (origin as { clientX: number }).clientX;
    const cy = (origin as { clientY: number }).clientY;
    if (cx > 0 || cy > 0) {
      return { x: cx, y: cy };
    }
    const target = (origin as { currentTarget?: EventTarget | null }).currentTarget;
    if (target && typeof (target as HTMLElement).getBoundingClientRect === 'function') {
      const rect = (target as HTMLElement).getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }

  if (typeof (origin as HTMLElement).getBoundingClientRect === 'function') {
    const rect = (origin as HTMLElement).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  return fallback;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function syncCloneState(source: HTMLElement, clone: HTMLElement): void {
  const srcControls = source.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >('input, textarea, select');
  const dstControls = clone.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >('input, textarea, select');
  const count = Math.min(srcControls.length, dstControls.length);
  for (let i = 0; i < count; i++) {
    const s = srcControls[i]!;
    const d = dstControls[i]!;
    if (s instanceof HTMLInputElement && d instanceof HTMLInputElement) {
      d.value = s.value;
      d.checked = s.checked;
    } else if (s instanceof HTMLTextAreaElement && d instanceof HTMLTextAreaElement) {
      d.value = s.value;
      d.textContent = s.value;
    } else if (s instanceof HTMLSelectElement && d instanceof HTMLSelectElement) {
      d.value = s.value;
    }
  }

  // Copy internal scroll offsets so scrollable lists/sidebars align pixel-for-pixel.
  if (source.scrollTop > 0) clone.scrollTop = source.scrollTop;
  if (source.scrollLeft > 0) clone.scrollLeft = source.scrollLeft;
  const srcEls = source.querySelectorAll<HTMLElement>('*');
  const dstEls = clone.querySelectorAll<HTMLElement>('*');
  const elCount = Math.min(srcEls.length, dstEls.length);
  for (let i = 0; i < elCount; i++) {
    const s = srcEls[i]!;
    const d = dstEls[i]!;
    if (s.scrollTop > 0 || s.scrollLeft > 0) {
      d.scrollTop = s.scrollTop;
      d.scrollLeft = s.scrollLeft;
    }
  }
}

export function runThemeRipple(apply: () => void, origin?: ThemeRippleOrigin): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    apply();
    return;
  }

  if (prefersReducedMotion()) {
    if (activeRipple) {
      activeRipple.cleanup();
      activeRipple = null;
    }
    apply();
    return;
  }

  const appRoot = document.getElementById('app') || document.getElementById('root');
  if (!appRoot || typeof appRoot.animate !== 'function') {
    if (activeRipple) {
      activeRipple.cleanup();
      activeRipple = null;
    }
    apply();
    return;
  }

  // If a ripple is already running, settle & clear it cleanly before snapshotting.
  if (activeRipple) {
    activeRipple.cleanup();
    activeRipple = null;
  }

  const html = document.documentElement;
  const body = document.body;
  const { x, y } = resolvePoint(origin);
  const vw = window.innerWidth;

  // Snapshot previous theme attributes & resolved body background before switching.
  const oldStyle = html.getAttribute('data-style') || 'slate';
  const oldTheme =
    html.getAttribute('data-theme') || (html.classList.contains('dark') ? 'dark' : 'light');
  const oldBodyComputed = window.getComputedStyle(body);
  const oldBgColor = oldBodyComputed.backgroundColor;
  const oldBgImage = oldBodyComputed.backgroundImage;
  const oldBgSize = oldBodyComputed.backgroundSize;
  const oldColor = oldBodyComputed.color;
  const scrollX = window.scrollX || 0;
  const scrollY = window.scrollY || 0;

  // Build pinned underlay holding a pixel-accurate clone of the previous theme.
  const underlay = document.createElement('div');
  underlay.setAttribute('data-ripple-underlay', '');
  underlay.setAttribute('data-style', oldStyle);
  underlay.setAttribute('data-theme', oldTheme);
  underlay.setAttribute('aria-hidden', 'true');
  underlay.style.position = 'fixed';
  underlay.style.top = '0';
  underlay.style.left = '0';
  underlay.style.right = '0';
  underlay.style.bottom = 'calc(0px - var(--bottom-fix, 0px))';
  underlay.style.zIndex = '0';
  underlay.style.pointerEvents = 'none';
  underlay.style.overflow = 'hidden';
  underlay.style.contain = 'strict';
  underlay.style.margin = '0';
  underlay.style.backgroundColor = oldBgColor;
  underlay.style.backgroundImage = oldBgImage;
  underlay.style.backgroundSize = oldBgSize;
  underlay.style.color = oldColor;

  const clone = appRoot.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.setAttribute('data-ripple-clone', '');
  clone.style.pointerEvents = 'none';
  if (scrollX > 0 || scrollY > 0) {
    clone.style.transform = `translate3d(${-scrollX}px, ${-scrollY}px, 0)`;
  }
  syncCloneState(appRoot, clone);

  // When scrolled, clip-path/transform turn appRoot & clone into containing blocks for fixed
  // descendants (e.g. sidebar rail, mobile topbar). Compensate with standalone `translate`.
  const fixedCompensations: Array<{ el: HTMLElement; prevTranslate: string }> = [];
  if (scrollX > 0 || scrollY > 0) {
    const liveNodes = appRoot.querySelectorAll<HTMLElement>('*');
    const cloneNodes = clone.querySelectorAll<HTMLElement>('*');
    const offset = `${scrollX}px ${scrollY}px`;
    const fixedIndices: number[] = [];
    for (let idx = 0; idx < liveNodes.length; idx++) {
      if (window.getComputedStyle(liveNodes[idx]!).position === 'fixed') {
        fixedIndices.push(idx);
      }
    }
    for (const idx of fixedIndices) {
      const node = liveNodes[idx]!;
      fixedCompensations.push({ el: node, prevTranslate: node.style.translate });
      node.style.translate = offset;
      const cloneNode = cloneNodes[idx];
      if (cloneNode) cloneNode.style.translate = offset;
    }
  }

  underlay.appendChild(clone);
  body.appendChild(underlay);

  const vh = Math.max(
    window.innerHeight,
    underlay.getBoundingClientRect().height || window.innerHeight,
  );
  const endRadius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));

  // Switch the live DOM to the new theme right away.
  const prevRootInline = {
    position: appRoot.style.position,
    zIndex: appRoot.style.zIndex,
    minHeight: appRoot.style.minHeight,
    backgroundColor: appRoot.style.backgroundColor,
    backgroundImage: appRoot.style.backgroundImage,
    backgroundSize: appRoot.style.backgroundSize,
    color: appRoot.style.color,
    clipPath: appRoot.style.clipPath,
    willChange: appRoot.style.willChange,
  };

  // Lock appRoot behind the initial 0px clip BEFORE apply() mutates theme attributes,
  // so WebKit never flashes a single unclipped frame of the new theme.
  const startClip = `circle(0px at ${x}px ${y}px)`;
  const endClip = `circle(${endRadius}px at ${x}px ${y}px)`;

  const seq = ++activeTransitionSeq;
  html.classList.add('theme-rippling');
  appRoot.style.position = prevRootInline.position || 'relative';
  appRoot.style.zIndex = '2';
  appRoot.style.minHeight =
    prevRootInline.minHeight || 'calc(var(--app-vh, 100vh) + var(--bottom-fix, 0px))';
  appRoot.style.willChange = 'clip-path';
  appRoot.style.clipPath = startClip;

  const restoreRootInline = () => {
    appRoot.style.position = prevRootInline.position;
    appRoot.style.zIndex = prevRootInline.zIndex;
    appRoot.style.minHeight = prevRootInline.minHeight;
    appRoot.style.backgroundColor = prevRootInline.backgroundColor;
    appRoot.style.backgroundImage = prevRootInline.backgroundImage;
    appRoot.style.backgroundSize = prevRootInline.backgroundSize;
    appRoot.style.color = prevRootInline.color;
    appRoot.style.clipPath = prevRootInline.clipPath;
    appRoot.style.willChange = prevRootInline.willChange;
    for (const item of fixedCompensations) {
      item.el.style.translate = item.prevTranslate;
    }
  };

  try {
    apply();
  } catch (err) {
    underlay.remove();
    restoreRootInline();
    html.classList.remove('theme-rippling');
    throw err;
  }

  // Paint the new theme's background directly on the clipped app root so paper
  // grid and translucent surfaces never let the underlay leak through.
  const newBodyComputed = window.getComputedStyle(body);
  appRoot.style.backgroundColor = newBodyComputed.backgroundColor;
  appRoot.style.backgroundImage = newBodyComputed.backgroundImage;
  appRoot.style.backgroundSize = newBodyComputed.backgroundSize;
  appRoot.style.color = newBodyComputed.color;

  // Soft concentric accent wave ring so even light-to-light flips read clearly.
  const ringDiameter = Math.ceil(endRadius * 2.08);
  const ring = document.createElement('div');
  ring.setAttribute('data-ripple-ring', '');
  ring.setAttribute('aria-hidden', 'true');
  ring.style.position = 'fixed';
  ring.style.left = `${x - ringDiameter / 2}px`;
  ring.style.top = `${y - ringDiameter / 2}px`;
  ring.style.width = `${ringDiameter}px`;
  ring.style.height = `${ringDiameter}px`;
  ring.style.borderRadius = '999px';
  ring.style.border = '2px solid color-mix(in srgb, var(--accent) 44%, transparent)';
  ring.style.pointerEvents = 'none';
  ring.style.zIndex = '9999';
  ring.style.transformOrigin = 'center center';
  ring.style.willChange = 'transform, opacity';
  body.appendChild(ring);

  let cleaned = false;
  let finishing = false;
  let rootAnim: Animation | null = null;
  let ringAnim: Animation | null = null;
  let safetyTimer: number | null = null;
  let finishRaf: number | null = null;

  const cleanupImmediate = () => {
    if (cleaned) return;
    cleaned = true;
    if (safetyTimer !== null) {
      window.clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (finishRaf !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(finishRaf);
      finishRaf = null;
    }
    try {
      rootAnim?.cancel();
    } catch {
      // ignore
    }
    try {
      ringAnim?.cancel();
    } catch {
      // ignore
    }
    underlay.remove();
    ring.remove();
    restoreRootInline();
    if (seq === activeTransitionSeq) {
      html.classList.remove('theme-rippling');
      activeRipple = null;
    }
  };

  // Unclip first and wait one frame before removing the underlay so WebKit never
  // flickers on the final frame; rapid interruptions still clean up synchronously.
  const finishCleanly = () => {
    if (cleaned || finishing) return;
    if (seq !== activeTransitionSeq || typeof window.requestAnimationFrame !== 'function') {
      cleanupImmediate();
      return;
    }
    finishing = true;
    appRoot.style.clipPath = 'none';
    finishRaf = window.requestAnimationFrame(() => {
      finishRaf = null;
      cleanupImmediate();
    });
  };

  activeRipple = { seq, cleanup: cleanupImmediate };

  try {
    rootAnim = appRoot.animate(
      { clipPath: [startClip, endClip] },
      {
        duration: THEME_RIPPLE_DURATION,
        easing: RIPPLE_EASING,
        fill: 'both',
      },
    );
    if (typeof ring.animate === 'function') {
      ringAnim = ring.animate(
        [
          { transform: 'scale(0)', opacity: 0.78 },
          { transform: 'scale(1)', opacity: 0 },
        ],
        {
          duration: THEME_RIPPLE_DURATION,
          easing: RIPPLE_EASING,
          fill: 'both',
        },
      );
    }
  } catch {
    cleanupImmediate();
    return;
  }

  // Fallback timer guarantees zero leaked overlay even if a WebView drops `finished`.
  safetyTimer = window.setTimeout(cleanupImmediate, THEME_RIPPLE_DURATION + 120);

  if (rootAnim?.finished && typeof rootAnim.finished.then === 'function') {
    rootAnim.finished.then(finishCleanly, cleanupImmediate);
  }
}
