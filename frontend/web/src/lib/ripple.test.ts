import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runThemeRipple, THEME_RIPPLE_DURATION } from '@today/shared/ripple';

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? matches : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

function makeFakeAnimation() {
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  const anim = {
    finished,
    cancel: vi.fn(),
  } as unknown as Animation;
  return { anim, resolveFinished };
}

describe('runThemeRipple (DOM dual-layer engine)', () => {
  let appRoot: HTMLDivElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.className = '';
    document.documentElement.setAttribute('data-style', 'slate');
    document.documentElement.setAttribute('data-theme', 'light');
    appRoot = document.createElement('div');
    appRoot.id = 'app';
    appRoot.innerHTML = '<button>dot</button><input value="hello" />';
    document.body.appendChild(appRoot);
    setReducedMotion(false);
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('degrades synchronously when prefers-reduced-motion is enabled', () => {
    setReducedMotion(true);
    const apply = vi.fn();
    runThemeRipple(apply, { x: 100, y: 120 });
    expect(apply).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-ripple-underlay]')).toBeNull();
    expect(document.querySelector('[data-ripple-ring]')).toBeNull();
  });

  it('clones old theme into underlay, animates clip-path + ring for 1050ms, and cleans up', async () => {
    const rootFake = makeFakeAnimation();
    const ringFake = makeFakeAnimation();
    const rootAnimate = vi.fn<
      (keyframes: { clipPath: string[] }, options: KeyframeAnimationOptions) => Animation
    >(() => rootFake.anim);
    const ringAnimate = vi.fn(() => ringFake.anim);
    appRoot.animate = rootAnimate as unknown as typeof appRoot.animate;
    HTMLElement.prototype.animate = ringAnimate as unknown as typeof HTMLElement.prototype.animate;

    const apply = vi.fn(() => {
      // Initial 0px clipPath and z-index must already be locked BEFORE apply() mutates theme tokens.
      expect(appRoot.style.zIndex).toBe('2');
      expect(appRoot.style.clipPath).toBe('circle(0px at 200px 150px)');
      document.documentElement.setAttribute('data-style', 'graphite');
      document.documentElement.setAttribute('data-theme', 'dark');
    });

    runThemeRipple(apply, { clientX: 200, clientY: 150 });
    expect(apply).toHaveBeenCalledOnce();
    expect(document.documentElement.classList.contains('theme-rippling')).toBe(true);

    const underlay = document.querySelector<HTMLElement>('[data-ripple-underlay]');
    const ring = document.querySelector<HTMLElement>('[data-ripple-ring]');
    expect(underlay).toBeTruthy();
    expect(underlay?.getAttribute('data-style')).toBe('slate');
    expect(underlay?.getAttribute('data-theme')).toBe('light');
    expect(ring).toBeTruthy();

    expect(rootAnimate).toHaveBeenCalledOnce();
    const firstCall = rootAnimate.mock.calls[0]!;
    expect(firstCall[0].clipPath[0]).toBe('circle(0px at 200px 150px)');
    expect(firstCall[1]).toMatchObject({ duration: THEME_RIPPLE_DURATION });

    rootFake.resolveFinished();
    await rootFake.anim.finished;
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(document.querySelector('[data-ripple-underlay]')).toBeNull();
    expect(document.querySelector('[data-ripple-ring]')).toBeNull();
    expect(document.documentElement.classList.contains('theme-rippling')).toBe(false);
    expect(appRoot.style.clipPath).toBe('');
  });

  it('syncs scrollTop/scrollLeft on scrollable descendants into the clone', async () => {
    const scroller = document.createElement('div');
    scroller.scrollTop = 180;
    scroller.scrollLeft = 24;
    appRoot.appendChild(scroller);

    const rootFake = makeFakeAnimation();
    appRoot.animate = vi.fn(() => rootFake.anim) as unknown as typeof appRoot.animate;
    HTMLElement.prototype.animate = vi.fn(
      () => makeFakeAnimation().anim,
    ) as unknown as typeof HTMLElement.prototype.animate;

    runThemeRipple(vi.fn(), { x: 100, y: 100 });
    const clone = document.querySelector<HTMLElement>('[data-ripple-clone]');
    const clonedScroller = clone?.querySelector('div');
    expect(clonedScroller?.scrollTop).toBe(180);
    expect(clonedScroller?.scrollLeft).toBe(24);

    rootFake.resolveFinished();
    await rootFake.anim.finished;
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });

  it('resolves origin from HTMLElement center when clientX/Y are zero', async () => {
    const rootFake = makeFakeAnimation();
    const animate = vi.fn<
      (keyframes: { clipPath: string[] }, options: KeyframeAnimationOptions) => Animation
    >(() => rootFake.anim);
    appRoot.animate = animate as unknown as typeof appRoot.animate;
    HTMLElement.prototype.animate = vi.fn(
      () => makeFakeAnimation().anim,
    ) as unknown as typeof HTMLElement.prototype.animate;

    const btn = document.createElement('button');
    btn.getBoundingClientRect = () => ({ left: 100, top: 200, width: 40, height: 20 }) as DOMRect;
    runThemeRipple(vi.fn(), { clientX: 0, clientY: 0, currentTarget: btn });
    expect(animate.mock.calls[0]![0].clipPath[0]).toBe('circle(0px at 120px 210px)');
    rootFake.resolveFinished();
    await rootFake.anim.finished;
  });

  it('cancels and cleans up an in-flight ripple when clicked rapidly', async () => {
    const first = makeFakeAnimation();
    const second = makeFakeAnimation();
    appRoot.animate = vi
      .fn()
      .mockReturnValueOnce(first.anim)
      .mockReturnValueOnce(second.anim) as unknown as typeof appRoot.animate;
    HTMLElement.prototype.animate = vi.fn(
      () => makeFakeAnimation().anim,
    ) as unknown as typeof HTMLElement.prototype.animate;

    runThemeRipple(vi.fn(), { x: 10, y: 10 });
    runThemeRipple(vi.fn(), { x: 500, y: 400 });

    expect(first.anim.cancel).toHaveBeenCalledOnce();
    expect(document.querySelectorAll('[data-ripple-underlay]').length).toBe(1);
    expect(document.querySelectorAll('[data-ripple-ring]').length).toBe(1);

    second.resolveFinished();
    await second.anim.finished;
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    expect(document.querySelector('[data-ripple-underlay]')).toBeNull();
    expect(document.documentElement.classList.contains('theme-rippling')).toBe(false);
  });

  it('cleans up via safety timeout even if finished never resolves', () => {
    vi.useFakeTimers();
    const neverAnim = {
      finished: new Promise<void>(() => {}),
      cancel: vi.fn(),
    } as unknown as Animation;
    appRoot.animate = vi.fn(() => neverAnim) as unknown as typeof appRoot.animate;
    HTMLElement.prototype.animate = vi.fn(
      () => neverAnim,
    ) as unknown as typeof HTMLElement.prototype.animate;

    runThemeRipple(vi.fn(), { x: 50, y: 50 });
    expect(document.querySelector('[data-ripple-underlay]')).toBeTruthy();

    vi.advanceTimersByTime(THEME_RIPPLE_DURATION + 200);
    expect(document.querySelector('[data-ripple-underlay]')).toBeNull();
    expect(document.querySelector('[data-ripple-ring]')).toBeNull();
    expect(document.documentElement.classList.contains('theme-rippling')).toBe(false);
  });

  it('pins underlay bottom with --bottom-fix and compensates fixed descendants when scrolled', async () => {
    const rail = document.createElement('aside');
    rail.style.position = 'fixed';
    rail.style.translate = '2px 0px';
    appRoot.appendChild(rail);

    Object.defineProperty(window, 'scrollX', { value: 0, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 180, configurable: true });

    const rootFake = makeFakeAnimation();
    appRoot.animate = vi.fn(() => rootFake.anim) as unknown as typeof appRoot.animate;
    HTMLElement.prototype.animate = vi.fn(
      () => makeFakeAnimation().anim,
    ) as unknown as typeof HTMLElement.prototype.animate;

    runThemeRipple(vi.fn(), { x: 200, y: 120 });

    const underlay = document.querySelector<HTMLElement>('[data-ripple-underlay]')!;
    expect(underlay.style.bottom).toBe('calc(0px - var(--bottom-fix, 0px))');
    expect(rail.style.translate).toBe('0px 180px');
    const clonedRail = underlay.querySelector<HTMLElement>('aside')!;
    expect(clonedRail.style.translate).toBe('0px 180px');

    rootFake.resolveFinished();
    await rootFake.anim.finished;
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(rail.style.translate).toBe('2px 0px');
    expect(document.querySelector('[data-ripple-underlay]')).toBeNull();
  });
});
