import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '@/components/Confirm';
import { DaysPage } from './DaysPage';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      almanac: async (year: number) => ({
        year,
        from: `${year - 1}-12-15`,
        to: `${year}-12-31`,
        events: [
          {
            date: `${year}-01-01`,
            title: '元旦节',
            kind: 'festival' as const,
            holiday_kind: 'off' as const,
          },
          {
            date: `${year}-01-05`,
            title: '小寒',
            kind: 'solar_term' as const,
          },
        ],
      }),
      days: async () => ({
        today: '2026-12-31',
        events: [
          {
            id: 'd1',
            title: '新年假期',
            kind: 'countdown' as const,
            target_date: '2027-01-01',
            next_date: '2027-01-01',
            repeat_rule: 'yearly' as const,
            icon: 'sun',
            color: '',
            pinned: true,
            remind_days_before: 1,
            done: false,
            notes: '',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            days_delta: 1,
          },
          {
            id: 'd2',
            title: '去冰岛看极光',
            kind: 'bucket' as const,
            target_date: '',
            repeat_rule: 'none' as const,
            icon: 'sparkles',
            color: '',
            pinned: false,
            remind_days_before: -1,
            done: false,
            notes: '',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            days_delta: 0,
          },
        ],
      }),
    },
  };
});

describe('DaysPage', () => {
  it('renders countdown cards and switches to bucket list tab', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <MemoryRouter>
            <DaysPage />
          </MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('新年假期')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /时间轴/ }));
    expect(await screen.findByText('元旦节')).toBeTruthy();
    expect(await screen.findByText('小寒')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /心愿/ }));
    expect(await screen.findByText('去冰岛看极光')).toBeTruthy();
  });
});
