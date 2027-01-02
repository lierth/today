import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CalendarPage from './CalendarPage';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      today: async () => ({
        day: { key: '2027-01-01', label: '1/1', lunar: '冬月廿四' },
        items: [],
        carried: [],
        summary: { total: 0, done: 0 },
      }),
      inbox: async () => ({ items: [] }),
      days: async () => ({ today: '2027-01-01', events: [] }),
      subscriptions: async () => ({
        today: '2027-01-01',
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
      habitTimeline: async () => ({ logs: [] }),
      calendar: async () => ({
        days: [
          {
            date: '2027-01-01',
            lunar: '冬月廿四',
            lunar_label: '农历冬月廿四',
            lunar_day: '廿四',
            festival: '元旦',
            holiday_name: '元旦节',
            holiday_kind: 'off' as const,
            items: [],
          },
          {
            date: '2027-01-04',
            lunar: '冬月廿七',
            lunar_label: '农历冬月廿七',
            lunar_day: '廿七',
            holiday_name: '春节调休',
            holiday_kind: 'work' as const,
            items: [],
          },
          {
            date: '2027-01-05',
            lunar: '冬月廿八',
            lunar_label: '农历冬月廿八',
            lunar_day: '廿八',
            solar_term: '小寒',
            items: [],
          },
        ],
      }),
    },
  };
});

describe('CalendarPage almanac annotations', () => {
  beforeEach(() => {
    window.sessionStorage.removeItem('today-calendar-view');
  });

  it('shows holiday off/work pills, prioritizes festival > solar term > lunar day, and displays selected day details', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CalendarPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('元旦')).toBeTruthy();
    expect(screen.getAllByText('休').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('班').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('小寒')).toBeTruthy();
    expect(screen.getByText('廿七')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /2027-01-01/ }));
    expect(screen.getByText('元旦节 · 休')).toBeTruthy();
    expect(screen.getByText('农历冬月廿四')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /2027-01-05/ }));
    expect(await screen.findByText('农历冬月廿八')).toBeTruthy();
  });

  it('collapses smoothly to the selected date week row and expands back to full month', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CalendarPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const targetDayBtn = await screen.findByRole('button', { name: /2027-01-05/ });
    fireEvent.click(targetDayBtn);

    const collapseBtn = screen.getByRole('button', { name: '折叠为本周视图' });
    expect(collapseBtn.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(collapseBtn);

    const expandBtn = screen.getByRole('button', { name: '展开完整月视图' });
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
    expect(window.sessionStorage.getItem('today-calendar-view')).toBe('week');

    const rowgroup = screen.getByRole('grid').querySelector('[role="rowgroup"]');
    expect(rowgroup).not.toBeNull();
    const rowWrappers = Array.from(rowgroup!.children);
    expect(rowWrappers.length).toBeGreaterThanOrEqual(5);

    const activeWrapper = rowWrappers.find((el) => el.contains(targetDayBtn));
    expect(activeWrapper).toBeTruthy();
    expect(activeWrapper?.getAttribute('aria-hidden')).toBeNull();
    expect(activeWrapper?.className).toContain('grid-rows-[1fr]');

    for (const wrapper of rowWrappers) {
      if (wrapper === activeWrapper) continue;
      expect(wrapper.getAttribute('aria-hidden')).toBe('true');
      expect(wrapper.className).toContain('grid-rows-[0fr]');
    }

    fireEvent.click(expandBtn);
    const restoredCollapseBtn = screen.getByRole('button', { name: '折叠为本周视图' });
    expect(restoredCollapseBtn.getAttribute('aria-expanded')).toBe('true');
    expect(window.sessionStorage.getItem('today-calendar-view')).toBe('month');
    for (const wrapper of rowWrappers) {
      expect(wrapper.getAttribute('aria-hidden')).toBeNull();
      expect(wrapper.className).toContain('grid-rows-[1fr]');
    }
  });
});
