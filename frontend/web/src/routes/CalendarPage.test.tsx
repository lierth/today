import { describe, expect, it, vi } from 'vitest';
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
    expect(screen.getByText('元旦节 · 休')).toBeTruthy();
    expect(screen.getByText('农历冬月廿四')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /2027-01-05/ }));
    expect(await screen.findByText('农历冬月廿八')).toBeTruthy();
  });
});
