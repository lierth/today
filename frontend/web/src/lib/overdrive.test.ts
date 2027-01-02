import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  burstCheckSpark,
  captureElementRects,
  playFlipTransitions,
} from './overdrive';

function makeRect(left: number, top: number, width = 40, height = 40): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('overdrive motion helpers', () => {
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({
        matches: false,
        media: '',
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: origMatchMedia,
    });
    document.body.innerHTML = '';
  });

  it('skips FLIP and sparks when prefers-reduced-motion is enabled', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({
        matches: true,
        media: '',
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });

    const el = document.createElement('div');
    const animate = vi.fn().mockReturnValue({ onfinish: null, oncancel: null });
    el.getBoundingClientRect = () => makeRect(100, 100, 200, 200);
    el.animate = animate;
    el.dataset.flipId = 'a';
    document.body.appendChild(el);

    const prev = new Map<string, DOMRect>([['a', makeRect(0, 0, 100, 40)]]);
    expect(playFlipTransitions(prev)).toBe(0);
    expect(animate).not.toHaveBeenCalled();

    burstCheckSpark(el);
    expect(document.body.children.length).toBe(1);
  });

  it('animates only FLIP nodes that moved more than 2px', () => {
    const still = document.createElement('div');
    still.dataset.flipId = 'still';
    still.getBoundingClientRect = () => makeRect(0, 0, 100, 40);
    still.animate = vi.fn().mockReturnValue({ onfinish: null, oncancel: null });

    const moved = document.createElement('div');
    moved.dataset.flipId = 'moved';
    moved.getBoundingClientRect = () => makeRect(0, 0, 100, 40);
    moved.animate = vi.fn().mockReturnValue({ onfinish: null, oncancel: null });

    document.body.append(still, moved);

    const prev = captureElementRects();
    still.getBoundingClientRect = () => makeRect(0, 1, 100, 40);
    moved.getBoundingClientRect = () => makeRect(0, 64, 100, 40);

    const count = playFlipTransitions(prev);
    expect(count).toBe(1);
    expect(still.animate).not.toHaveBeenCalled();
    expect(moved.animate).toHaveBeenCalledTimes(1);
  });
});
