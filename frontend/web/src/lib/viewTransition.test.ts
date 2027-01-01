import { afterEach, describe, expect, it, vi } from 'vitest';
import { runViewTransition } from './viewTransition';

function setReducedMotion(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reduced : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

describe('runViewTransition', () => {
  const originalStart = (
    document as unknown as { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }
  ).startViewTransition;

  afterEach(() => {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: originalStart,
    });
    delete document.documentElement.dataset['vt'];
    document.documentElement.classList.remove('theme-rippling');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    setReducedMotion(false);
  });

  it('skips view transition under reduced motion or during theme ripple', () => {
    const startSpy = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: startSpy,
    });
    const update = vi.fn();

    setReducedMotion(true);
    expect(runViewTransition(update)).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
    expect(startSpy).not.toHaveBeenCalled();

    setReducedMotion(false);
    document.documentElement.classList.add('theme-rippling');
    expect(runViewTransition(update)).toBe(false);
    expect(update).toHaveBeenCalledTimes(2);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('sets data-vt during transition and clears it even if finished rejects', async () => {
    let finishReject!: (err: unknown) => void;
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: vi.fn((cb: () => void) => {
        expect(document.documentElement.dataset['vt']).toBe('route');
        cb();
        return {
          finished: new Promise<void>((_, reject) => {
            finishReject = reject;
          }),
        };
      }),
    });

    const update = vi.fn();
    expect(runViewTransition(update, 'route')).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset['vt']).toBe('route');

    finishReject(new Error('AbortError'));
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement.dataset['vt']).toBeUndefined();
  });
});
