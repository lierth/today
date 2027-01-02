import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from './UpdateBanner';

const mocks = vi.hoisted(() => {
  const listeners = new Set<(buildId: string) => void>();
  return {
    listeners,
    checkServerVersion: vi.fn<() => Promise<string | null>>(),
    clearLegacyCachesAndReload: vi.fn<() => Promise<void>>(),
    subscribeServerBuild: vi.fn((listener: (buildId: string) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    emitBuild(buildId: string) {
      for (const listener of listeners) {
        listener(buildId);
      }
    },
  };
});

vi.mock('@/lib/pwa', () => ({
  checkServerVersion: mocks.checkServerVersion,
  clearLegacyCachesAndReload: mocks.clearLegacyCachesAndReload,
  subscribeServerBuild: mocks.subscribeServerBuild,
}));

describe('UpdateBanner', () => {
  beforeEach(() => {
    mocks.listeners.clear();
    mocks.checkServerVersion.mockReset().mockResolvedValue(null);
    mocks.clearLegacyCachesAndReload.mockReset().mockResolvedValue(undefined);
    mocks.subscribeServerBuild.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  it('renders as a fixed floating toast portaled to document.body and supports reload and dismiss', async () => {
    mocks.checkServerVersion.mockResolvedValue('build-new');
    const { container } = render(<UpdateBanner />);

    const banner = await screen.findByRole('status');
    expect(banner.textContent).toContain('发现新版本，刷新即可使用');
    expect(banner.getAttribute('aria-live')).toBe('polite');

    const wrapper = banner.parentElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.className).toContain('fixed');
    expect(wrapper?.parentElement).toBe(document.body);
    expect(container.contains(banner)).toBe(false);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '立即刷新' }));
    expect(mocks.clearLegacyCachesAndReload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '稍后提醒' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows immediately on pushed build updates and re-opens when a newer build replaces a dismissed one', async () => {
    render(<UpdateBanner />);
    expect(screen.queryByRole('status')).toBeNull();

    act(() => {
      mocks.emitBuild('build-v1');
    });
    expect(screen.getByRole('status')).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '稍后提醒' }));
    expect(screen.queryByRole('status')).toBeNull();

    // Same build stays dismissed.
    act(() => {
      mocks.emitBuild('build-v1');
    });
    expect(screen.queryByRole('status')).toBeNull();

    // A newer build re-opens the toast.
    act(() => {
      mocks.emitBuild('build-v2');
    });
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('re-checks on focus, online, and 10s visible interval only', async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    render(<UpdateBanner />);
    expect(mocks.checkServerVersion).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
      window.dispatchEvent(new Event('focus'));
    });
    expect(mocks.checkServerVersion).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
      window.dispatchEvent(new Event('online'));
    });
    expect(mocks.checkServerVersion).toHaveBeenCalledTimes(3);

    // Debounce suppresses rapid duplicate checks.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      window.dispatchEvent(new Event('focus'));
    });
    expect(mocks.checkServerVersion).toHaveBeenCalledTimes(3);

    // Hidden tabs skip the 10s polling tick.
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(mocks.checkServerVersion).toHaveBeenCalledTimes(3);

    // Visible tabs poll every 10s.
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(mocks.checkServerVersion).toHaveBeenCalledTimes(4);
  });
});
