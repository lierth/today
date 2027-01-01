import { afterEach, describe, expect, it, vi } from 'vitest';
import { haptic } from './haptics';

function setMatchMedia(reduced: boolean) {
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

describe('haptic', () => {
  const originalUserAgent = navigator.userAgent;
  const originalPlatform = navigator.platform;
  const originalVibrate = navigator.vibrate;

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUserAgent,
    });
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: originalPlatform,
    });
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: originalVibrate,
    });
    document.querySelectorAll('[data-haptic="1"]').forEach((el) => el.remove());
    setMatchMedia(false);
  });

  it('uses Vibration API patterns for light, medium, and success', () => {
    setMatchMedia(false);
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });

    haptic('light');
    haptic('medium');
    haptic('success');

    expect(vibrate).toHaveBeenNthCalledWith(1, 8);
    expect(vibrate).toHaveBeenNthCalledWith(2, 14);
    expect(vibrate).toHaveBeenNthCalledWith(3, [10, 28, 12]);
  });

  it('skips feedback when prefers-reduced-motion is enabled', () => {
    setMatchMedia(true);
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });

    haptic('success');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('reuses a single hidden iOS switch control when vibrate is unavailable', () => {
    setMatchMedia(false);
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });

    haptic('light');
    const inputs = document.querySelectorAll('input[data-haptic="1"]');
    const labels = document.querySelectorAll('label[data-haptic="1"]');
    expect(inputs.length).toBe(1);
    expect(labels.length).toBe(1);
    expect(inputs[0]?.getAttribute('switch')).toBe('');
    expect(inputs[0]?.getAttribute('aria-hidden')).toBe('true');

    const label = labels[0] as HTMLLabelElement;
    const clickSpy = vi.spyOn(label, 'click');
    haptic('medium');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('input[data-haptic="1"]').length).toBe(1);
  });
});
