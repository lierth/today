/**
 * Lightweight native motion helpers (zero external dependencies).
 * - Exponential ease-out FLIP list transitions via WAAPI (zero bounce/spring)
 * - Subtle radial check sparks
 * Respects `prefers-reduced-motion` and degrades cleanly in SSR / jsdom.
 */

const FLIP_DURATION_MS = 320;
const FLIP_MIN_DELTA_PX = 2;
const SPARK_DURATION_MS = 340;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function captureElementRects(container?: ParentNode | null): Map<string, DOMRect> {
  const map = new Map<string, DOMRect>();
  if (typeof document === 'undefined') return map;
  const root = container ?? document;
  const nodes = root.querySelectorAll<HTMLElement>('[data-flip-id]');
  nodes.forEach((node) => {
    const id = node.dataset.flipId;
    if (!id) return;
    map.set(id, node.getBoundingClientRect());
  });
  return map;
}

export function playFlipTransitions(
  prevRects: Map<string, DOMRect>,
  container?: ParentNode | null,
): number {
  if (prevRects.size === 0 || prefersReducedMotion() || typeof document === 'undefined') return 0;
  const root = container ?? document;
  const nodes = root.querySelectorAll<HTMLElement>('[data-flip-id]');
  let animated = 0;

  nodes.forEach((node) => {
    const id = node.dataset.flipId;
    if (!id) return;
    const prev = prevRects.get(id);
    if (!prev) return;
    if (typeof node.animate !== 'function') return;

    const next = node.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.abs(dx) <= FLIP_MIN_DELTA_PX && Math.abs(dy) <= FLIP_MIN_DELTA_PX) return;

    const prevZ = node.style.zIndex;
    node.style.zIndex = '10';

    const anim = node.animate(
      [
        { transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration: FLIP_DURATION_MS,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
    );

    const cleanup = () => {
      node.style.zIndex = prevZ;
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
    window.setTimeout(cleanup, FLIP_DURATION_MS + 80);
    animated++;
  });

  return animated;
}

export function burstCheckSpark(el: HTMLElement | null): void {
  if (!el || prefersReducedMotion() || typeof document === 'undefined') return;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;

  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null;
  const color =
    computed?.backgroundColor && computed.backgroundColor !== 'rgba(0, 0, 0, 0)'
      ? computed.backgroundColor
      : 'var(--accent)';

  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, {
    position: 'fixed',
    left: `${cx}px`,
    top: `${cy}px`,
    width: '0px',
    height: '0px',
    pointerEvents: 'none',
    zIndex: '120',
  });
  document.body.appendChild(layer);

  // Subtle concentric ripple ring
  const ring = document.createElement('span');
  Object.assign(ring.style, {
    position: 'absolute',
    left: '-9px',
    top: '-9px',
    width: '18px',
    height: '18px',
    borderRadius: '999px',
    border: `1.5px solid ${color}`,
    opacity: '0.65',
  });
  layer.appendChild(ring);
  if (typeof ring.animate === 'function') {
    ring.animate(
      [
        { transform: 'scale(0.8)', opacity: 0.7 },
        { transform: 'scale(2.15)', opacity: 0 },
      ],
      { duration: SPARK_DURATION_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' },
    );
  }

  // 6 tiny radial sparks
  const sparkCount = 6;
  for (let i = 0; i < sparkCount; i++) {
    const angle = (Math.PI * 2 * i) / sparkCount - Math.PI / 6;
    const dist = 14 + (i % 2) * 5;
    const dot = document.createElement('span');
    Object.assign(dot.style, {
      position: 'absolute',
      left: '-2px',
      top: '-2px',
      width: '4px',
      height: '4px',
      borderRadius: '999px',
      backgroundColor: color,
    });
    layer.appendChild(dot);
    if (typeof dot.animate === 'function') {
      dot.animate(
        [
          { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.95 },
          {
            transform: `translate3d(${(Math.cos(angle) * dist).toFixed(1)}px, ${(Math.sin(angle) * dist).toFixed(1)}px, 0) scale(0.25)`,
            opacity: 0,
          },
        ],
        { duration: SPARK_DURATION_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' },
      );
    }
  }

  window.setTimeout(() => layer.remove(), SPARK_DURATION_MS + 60);
}
