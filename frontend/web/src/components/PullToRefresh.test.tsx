import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_REFRESH_SPIN_MS,
  PULL_MAX_PX,
  PullToRefresh,
} from './PullToRefresh';

vi.mock('@/lib/useSwipeDismiss', () => ({
  useIsMobile: () => true,
}));

function makeTouchEvent(type: string, clientX: number, clientY: number) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(ev, 'touches', {
    configurable: true,
    value: [{ clientX, clientY }],
  });
  return ev;
}

describe('PullToRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('centers indicator without -translate-x-1/2, uses vertical-only transform capped at PULL_MAX_PX, prevents default touchmove, and clears inline transform after refresh', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    render(
      <PullToRefresh onRefresh={onRefresh}>
        <div>列表内容</div>
      </PullToRefresh>,
    );

    const indicator = screen.getByText('下拉刷新').parentElement as HTMLElement;
    const content = screen.getByText('列表内容').parentElement as HTMLElement;
    const container = content.parentElement as HTMLElement;

    expect(indicator.className).not.toContain('-translate-x-1/2');
    expect(indicator.className).not.toContain('left-1/2');
    expect(indicator.className).not.toContain('rounded-full');
    expect(indicator.className).not.toContain('border');
    expect(indicator.className).not.toContain('bg-[var(--surface)]');
    expect(indicator.className).not.toContain('shadow-[var(--shadow-card)]');
    expect(indicator.parentElement?.className).toContain('justify-center');
    expect(indicator.parentElement?.className).toContain('inset-x-0');

    fireEvent.touchStart(container, { touches: [{ clientX: 180, clientY: 100 }] });

    const moveEv = makeTouchEvent('touchmove', 180, 600);
    act(() => {
      container.dispatchEvent(moveEv);
    });

    expect(moveEv.defaultPrevented).toBe(true);
    expect(indicator.style.transform).toMatch(/^translate3d\(0, -?\d+px, 0\)$/);
    expect(indicator.style.transform).not.toContain('-50%');

    const contentMatch = content.style.transform.match(/^translate3d\(0, (\d+)px, 0\)$/);
    expect(contentMatch).not.toBeNull();
    const pulledPx = Number(contentMatch?.[1]);
    expect(pulledPx).toBeGreaterThan(0);
    expect(pulledPx).toBeLessThanOrEqual(PULL_MAX_PX);

    fireEvent.touchEnd(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MIN_REFRESH_SPIN_MS + 300);
    });

    expect(indicator.style.transform).toBe('');
    expect(content.style.transform).toBe('');
  });

  it('triggers refresh when pulling from document.body blank area and allows Retina subpixel scrollY', async () => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0.5 });
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    render(
      <PullToRefresh onRefresh={onRefresh}>
        <div>短页内容</div>
      </PullToRefresh>,
    );

    act(() => {
      document.body.dispatchEvent(makeTouchEvent('touchstart', 20, 620));
    });
    const moveEv = makeTouchEvent('touchmove', 20, 960);
    act(() => {
      document.body.dispatchEvent(moveEv);
    });
    expect(moveEv.defaultPrevented).toBe(true);

    act(() => {
      document.body.dispatchEvent(makeTouchEvent('touchend', 20, 960));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MIN_REFRESH_SPIN_MS + 300);
    });
  });

  it('ignores pulls while a dialog is open or when starting inside the mobile bottom bar', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    render(
      <PullToRefresh onRefresh={onRefresh}>
        <div>内容</div>
      </PullToRefresh>,
    );

    const dialog = document.createElement('div');
    dialog.setAttribute('data-slot', 'dialog-content');
    document.body.appendChild(dialog);
    act(() => {
      document.body.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
    });
    const dialogMove = makeTouchEvent('touchmove', 180, 600);
    act(() => {
      document.body.dispatchEvent(dialogMove);
    });
    act(() => {
      document.body.dispatchEvent(makeTouchEvent('touchend', 180, 600));
    });
    expect(dialogMove.defaultPrevented).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
    dialog.remove();

    const bottomBar = document.createElement('nav');
    bottomBar.className = 'mobile-bottom-bar';
    document.body.appendChild(bottomBar);
    act(() => {
      bottomBar.dispatchEvent(makeTouchEvent('touchstart', 180, 780));
    });
    const barMove = makeTouchEvent('touchmove', 180, 1100);
    act(() => {
      bottomBar.dispatchEvent(barMove);
    });
    act(() => {
      bottomBar.dispatchEvent(makeTouchEvent('touchend', 180, 1100));
    });
    expect(barMove.defaultPrevented).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
    bottomBar.remove();
  });
});
