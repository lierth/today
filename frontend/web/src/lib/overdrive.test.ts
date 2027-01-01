import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  burstCheckSpark,
  captureElementRects,
  consumeMorphOrigin,
  launchDayClearCelebration,
  playFlipTransitions,
  playMorphEntrance,
  recordMorphOrigin,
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
    consumeMorphOrigin();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({ matches: false, media: '', addEventListener: () => {}, removeEventListener: () => {} }),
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

  it('records and consumes morph origin once within TTL and expires after TTL', () => {
    const btn = document.createElement('button');
    btn.getBoundingClientRect = () => makeRect(10, 20, 48, 48);

    recordMorphOrigin(btn);
    const first = consumeMorphOrigin();
    expect(first?.left).toBe(10);
    expect(consumeMorphOrigin()).toBeNull();

    recordMorphOrigin(btn);
    vi.advanceTimersByTime(900);
    expect(consumeMorphOrigin()).toBeNull();
  });

  it('skips morph entrance, FLIP, sparks, and confetti when prefers-reduced-motion is enabled', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({ matches: true, media: '', addEventListener: () => {}, removeEventListener: () => {} }),
    });

    const el = document.createElement('div');
    const animate = vi.fn().mockReturnValue({ onfinish: null, oncancel: null });
    el.getBoundingClientRect = () => makeRect(100, 100, 200, 200);
    el.animate = animate;
    document.body.appendChild(el);

    expect(playMorphEntrance(el, makeRect(0, 0, 40, 40))).toBe(false);
    expect(animate).not.toHaveBeenCalled();

    const prev = new Map<string, DOMRect>([['a', makeRect(0, 0, 100, 40)]]);
    el.dataset.flipId = 'a';
    expect(playFlipTransitions(prev)).toBe(0);
    expect(animate).not.toHaveBeenCalled();

    burstCheckSpark(el);
    expect(document.body.children.length).toBe(1);

    expect(launchDayClearCelebration(el)).toBe(false);
    expect(document.querySelector('canvas[data-celebration]')).toBeNull();
    expect(animate).toHaveBeenCalledTimes(1);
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

  it('degrades safely in jsdom when canvas 2d context is unavailable and removes the canvas', () => {
    const res = launchDayClearCelebration();
    expect(res).toBe(false);
    expect(document.querySelector('canvas[data-celebration]')).toBeNull();
  });
});
