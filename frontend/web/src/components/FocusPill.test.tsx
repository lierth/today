import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FocusPill, formatFocusClock } from './FocusPill';

const stopSpy = vi.fn().mockResolvedValue({ ok: true });
const hapticSpy = vi.fn();

vi.mock('@/lib/haptics', () => ({
  haptic: (kind?: string) => hapticSpy(kind),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      stopFocus: () => stopSpy(),
    },
  };
});

describe('FocusPill', () => {
  afterEach(() => {
    vi.useRealTimers();
    stopSpy.mockClear();
    hapticSpy.mockClear();
  });

  it('formats focus clocks cleanly', () => {
    expect(formatFocusClock(0)).toBe('00:00');
    expect(formatFocusClock(65)).toBe('01:05');
    expect(formatFocusClock(3661)).toBe('1:01:01');
  });

  it('ticks down locally, stops on button click, and auto-completes at 0 with success haptic', async () => {
    vi.useFakeTimers();
    const base = Date.parse('2027-01-01T10:00:00Z');
    vi.setSystemTime(base);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(['focus'], {
      focus: {
        item_id: 'it-1',
        title: '写周报',
        mode: 'countdown',
        duration_sec: 3,
        started_at: new Date(base).toISOString(),
        ends_at: new Date(base + 3000).toISOString(),
      },
    });

    render(
      <QueryClientProvider client={client}>
        <FocusPill />
      </QueryClientProvider>,
    );

    expect(screen.getByText('写周报')).toBeTruthy();
    expect(screen.getByText('00:03')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('00:02')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(hapticSpy).toHaveBeenCalledWith('success');
    expect(stopSpy).toHaveBeenCalledTimes(1);

    // Re-seed an active stopwatch session and stop it manually.
    stopSpy.mockClear();
    hapticSpy.mockClear();
    act(() => {
      client.setQueryData(['focus'], {
        focus: {
          title: '阅读',
          mode: 'stopwatch',
          duration_sec: 0,
          started_at: new Date(Date.now()).toISOString(),
        },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '结束专注' }));
      await Promise.resolve();
    });
    expect(hapticSpy).toHaveBeenCalledWith('light');
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });
});
