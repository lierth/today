import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlanPage } from './PlanPage';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      timeline: async (from: string, to: string) => ({
        today: '2027-01-02',
        from,
        to,
        earliest_year: 2026,
        almanac: [{ date: '2027-01-01', title: '元旦节', kind: 'festival' as const, holiday_kind: 'off' as const }],
        task_days: [],
      }),
      calendar: async () => ({ days: [] }),
      inbox: async () => ({ items: [] }),
      days: async () => ({ today: '2027-01-02', events: [] }),
      habitTimeline: async () => ({ logs: [] }),
      subscriptions: async () => ({
        today: '2027-01-02',
        subscriptions: [],
        summary: {
          active_count: 0,
          due_soon_count: 0,
          monthly_cny_cents: 0,
          yearly_cny_cents: 0,
          due_30d_cny_cents: 0,
          due_30d_count: 0,
          next_due: null,
        },
      }),
      upcoming: async () => ({ groups: [] }),
      matrix: async () => ({ q1: [], q2: [], q3: [], q4: [] }),
      categories: async () => [],
    },
  };
});

describe('PlanPage', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.scrollTo = vi.fn();
  });

  it('switches cleanly across all 4 views without duplicate headers or counts', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/plan']}>
          <PlanPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('tab', { name: '时间轴' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '日历' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '即将到来' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '四象限' })).toBeTruthy();
    expect(await screen.findByText('元旦节')).toBeTruthy();
    expect(container.querySelector('select')).toBeNull();
    expect(container.querySelector('input[type="date"]')).toBeNull();
    const initialStage = container.querySelector('.panel-stage');
    expect(initialStage).not.toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: '日历' }));
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
    const calendarStage = container.querySelector('.panel-stage');
    expect(calendarStage).not.toBeNull();
    expect(calendarStage).not.toBe(initialStage);

    fireEvent.click(screen.getByRole('tab', { name: '即将到来' }));
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: '四象限' }));
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('honors legacy defaultView prop for /calendar compatibility', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/calendar']}>
          <PlanPage defaultView="calendar" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('tab', { name: '日历' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
