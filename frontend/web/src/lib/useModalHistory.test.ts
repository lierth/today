import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModalHistoryForTest, useModalHistory } from './useModalHistory';

describe('useModalHistory', () => {
  beforeEach(() => {
    resetModalHistoryForTest();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    resetModalHistoryForTest();
  });

  it('pushes transient history state on open and closes only top modal on popstate (LIFO)', () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    const pushSpy = vi.spyOn(window.history, 'pushState');

    renderHook(
      ({ outerOpen, innerOpen }) => {
        useModalHistory(outerOpen, closeOuter, 'outer');
        useModalHistory(innerOpen, closeInner, 'inner');
      },
      { initialProps: { outerOpen: true, innerOpen: true } },
    );

    expect(pushSpy).toHaveBeenCalledTimes(2);
    expect(String(window.history.state?.__todayModal)).toContain('inner');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).toHaveBeenCalledTimes(0);

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(closeOuter).toHaveBeenCalledTimes(1);
    pushSpy.mockRestore();
  });

  it('calls onClose synchronously on dismiss and cleans stack via history.back', () => {
    const order: string[] = [];
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {
      order.push('history.back');
    });

    const { result } = renderHook(() =>
      useModalHistory(
        true,
        () => {
          order.push('onClose');
        },
        'drawer',
      ),
    );

    act(() => {
      result.current.dismiss();
    });

    expect(order).toEqual(['onClose', 'history.back']);
    backSpy.mockRestore();
  });

  it('strips __todayModal via replaceState on unmount fallback without calling history.back', () => {
    const backSpy = vi.spyOn(window.history, 'back');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const { unmount } = renderHook(() => useModalHistory(true, vi.fn(), 'sheet'));
    expect(window.history.state?.__todayModal).toBeTruthy();

    unmount();

    expect(backSpy).not.toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalled();
    expect(window.history.state?.__todayModal).toBeUndefined();

    backSpy.mockRestore();
    replaceSpy.mockRestore();
  });

  it('skips history.pushState and history.back in iOS standalone PWA while still closing synchronously', () => {
    const origUa = navigator.userAgent;
    const origStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });

    const pushSpy = vi.spyOn(window.history, 'pushState');
    const backSpy = vi.spyOn(window.history, 'back');
    const onClose = vi.fn();

    try {
      const { result, unmount } = renderHook(() => useModalHistory(true, onClose, 'ios-sheet'));
      expect(pushSpy).not.toHaveBeenCalled();

      act(() => {
        result.current.dismiss();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(backSpy).not.toHaveBeenCalled();
      unmount();
    } finally {
      pushSpy.mockRestore();
      backSpy.mockRestore();
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: origUa });
      Object.defineProperty(navigator, 'standalone', {
        configurable: true,
        value: origStandalone,
      });
    }
  });

  it('consumes pushed entry without calling history.back when skipBack is true', () => {
    const backSpy = vi.spyOn(window.history, 'back');
    const onClose = vi.fn();

    const { result, unmount } = renderHook(() => useModalHistory(true, onClose, 'more-sheet'));
    expect(window.history.state?.__todayModal).toBeTruthy();

    let hadEntry = false;
    act(() => {
      hadEntry = result.current.dismiss({ skipBack: true });
    });

    expect(hadEntry).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(backSpy).not.toHaveBeenCalled();
    expect(window.history.state?.__todayModal).toBeUndefined();

    unmount();
    expect(backSpy).not.toHaveBeenCalled();
    backSpy.mockRestore();
  });
});
