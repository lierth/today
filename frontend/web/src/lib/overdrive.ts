/**
 * Lightweight native motion & micro-celebration helpers (zero external dependencies).
 * - Trigger-origin morph entrance via WAAPI
 * - Critically damped FLIP list transitions via WAAPI
 * - Subtle Canvas 2D check sparks & 100% day-clear confetti burst
 * Respects `prefers-reduced-motion` and degrades cleanly in SSR / jsdom.
 */

const MORPH_TTL_MS = 800;
const FLIP_DURATION_MS = 320;
const FLIP_MIN_DELTA_PX = 2;
const SPARK_DURATION_MS = 340;
const CELEBRATION_DURATION_MS = 1350;
const CELEBRATION_COUNT = 44;

let lastMorphOrigin: { rect: DOMRect; ts: number } | null = null;
let activeCelebrationCleanup: (() => void) | null = null;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function recordMorphOrigin(el: HTMLElement | null): void {
  if (!el || typeof el.getBoundingClientRect !== 'function') return;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;
  lastMorphOrigin = { rect, ts: Date.now() };
}

export function consumeMorphOrigin(maxAgeMs = MORPH_TTL_MS): DOMRect | null {
  const entry = lastMorphOrigin;
  lastMorphOrigin = null;
  if (!entry) return null;
  if (Date.now() - entry.ts > maxAgeMs) return null;
  return entry.rect;
}

export function playMorphEntrance(
  targetEl: HTMLElement | null,
  originRect: DOMRect | null,
): boolean {
  if (!targetEl || !originRect || prefersReducedMotion()) return false;
  if (typeof targetEl.animate !== 'function') return false;

  const targetRect = targetEl.getBoundingClientRect();
  if (targetRect.width === 0 || targetRect.height === 0) return false;

  const dx = originRect.left + originRect.width / 2 - (targetRect.left + targetRect.width / 2);
  const dy = originRect.top + originRect.height / 2 - (targetRect.top + targetRect.height / 2);
  const sx = Math.max(0.18, Math.min(1, originRect.width / targetRect.width));
  const sy = Math.max(0.18, Math.min(1, originRect.height / targetRect.height));

  targetEl.animate(
    [
      {
        opacity: 0.45,
        transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`,
      },
      {
        opacity: 1,
        transform: 'translate3d(0, 0, 0) scale(1, 1)',
        offset: 0.42,
      },
      {
        opacity: 1,
        transform: 'translate3d(0, 0, 0) scale(1, 1)',
      },
    ],
    {
      duration: 320,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'none',
    },
  );
  return true;
}

/**
 * Sample a damped harmonic response curve from 0 -> 1 with smooth settling (no cartoonish jitter).
 */
function sampleDampedProgress(t: number): number {
  const zeta = 0.88;
  const omega = 13.5;
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  const decay = Math.exp(-zeta * omega * t);
  const raw = 1 - decay * (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t));
  return raw;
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
  const steps = 16;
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

    const endProgress = sampleDampedProgress(1);
    const keyframes: Keyframe[] = [];
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const p = i === steps ? 1 : sampleDampedProgress(frac) / endProgress;
      const inv = 1 - p;
      keyframes.push({
        transform: `translate3d(${(dx * inv).toFixed(2)}px, ${(dy * inv).toFixed(2)}px, 0)`,
        offset: frac,
      });
    }

    const anim = node.animate(keyframes, {
      duration: FLIP_DURATION_MS,
      easing: 'linear',
    });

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

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vrot: number;
  tilt: number;
  vtilt: number;
  color: string;
  shape: 'rect' | 'dot';
}

function readCelebrationPalette(): string[] {
  const fallback = ['#3250d2', '#1b8a5a', '#b4690e', '#c93b3b', '#4a6b62'];
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return fallback;
  }
  const styles = window.getComputedStyle(document.documentElement);
  const vars = ['--accent', '--success', '--warn', '--q1', '--q4'];
  return vars.map((name, i) => styles.getPropertyValue(name).trim() || fallback[i]!);
}

export function launchDayClearCelebration(originEl?: HTMLElement | null): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;

  if (prefersReducedMotion()) {
    if (originEl && typeof originEl.animate === 'function') {
      originEl.animate(
        [
          { boxShadow: '0 0 0 0 rgba(27, 138, 90, 0)' },
          { boxShadow: '0 0 0 6px var(--success-soft)' },
          { boxShadow: '0 0 0 0 rgba(27, 138, 90, 0)' },
        ],
        { duration: 680, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      );
    }
    return false;
  }

  activeCelebrationCleanup?.();

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.celebration = 'day-clear';
  canvas.className = 'pointer-events-none fixed inset-0 z-[120]';
  const width = window.innerWidth || 390;
  const height = window.innerHeight || 844;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  document.body.appendChild(canvas);

  const ctx = canvas.getContext?.('2d') ?? null;
  if (!ctx) {
    canvas.remove();
    return false;
  }
  ctx.scale(dpr, dpr);

  const rect = originEl?.getBoundingClientRect();
  const originX = rect && rect.width > 0 ? rect.left + rect.width / 2 : width / 2;
  const originY = rect && rect.height > 0 ? rect.top + rect.height / 2 : height * 0.24;
  const palette = readCelebrationPalette();

  const pieces: ConfettiPiece[] = Array.from({ length: CELEBRATION_COUNT }, (_, i) => {
    const spread = (Math.random() - 0.5) * Math.PI * 0.92;
    const speed = 260 + Math.random() * 340;
    const shape: 'rect' | 'dot' = i % 3 === 0 ? 'dot' : 'rect';
    return {
      x: originX + (Math.random() - 0.5) * 28,
      y: originY + (Math.random() - 0.5) * 10,
      vx: Math.sin(spread) * speed,
      vy: -Math.cos(spread) * speed * 0.88 - 80,
      w: shape === 'dot' ? 5 + Math.random() * 3 : 6 + Math.random() * 4,
      h: shape === 'dot' ? 5 : 3.5 + Math.random() * 2.5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 8,
      tilt: Math.random() * Math.PI,
      vtilt: 3 + Math.random() * 6,
      color: palette[i % palette.length]!,
      shape,
    };
  });

  let rafId = 0;
  let lastTs = 0;
  let startTs = 0;
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    canvas.remove();
    if (activeCelebrationCleanup === cleanup) activeCelebrationCleanup = null;
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') cleanup();
  };

  activeCelebrationCleanup = cleanup;
  document.addEventListener('visibilitychange', onVisibilityChange);

  const frame = (ts: number) => {
    if (cleaned) return;
    if (!startTs) {
      startTs = ts;
      lastTs = ts;
    }
    const elapsed = ts - startTs;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    if (elapsed >= CELEBRATION_DURATION_MS) {
      cleanup();
      return;
    }

    ctx.clearRect(0, 0, width, height);
    const fadeStart = CELEBRATION_DURATION_MS * 0.58;
    const globalAlpha =
      elapsed > fadeStart
        ? Math.max(0, 1 - (elapsed - fadeStart) / (CELEBRATION_DURATION_MS - fadeStart))
        : 1;

    for (const p of pieces) {
      p.vy += 680 * dt;
      const drag = Math.pow(0.28, dt);
      p.vx *= drag;
      p.vy *= 0.992;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      p.tilt += p.vtilt * dt;

      ctx.save();
      ctx.globalAlpha = globalAlpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'dot') {
        ctx.beginPath();
        ctx.arc(0, 0, p.w * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const scaleY = Math.max(0.2, Math.abs(Math.cos(p.tilt)));
        ctx.fillRect(-p.w / 2, (-p.h * scaleY) / 2, p.w, p.h * scaleY);
      }
      ctx.restore();
    }

    rafId = window.requestAnimationFrame(frame);
  };

  rafId = window.requestAnimationFrame(frame);
  return true;
}
