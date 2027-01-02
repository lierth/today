import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '@/components/Confirm';
import { HabitsPage } from './HabitsPage';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      habits: async () => ({
        today: '2026-12-31',
        groups: [{ id: 'g1', name: '健康', sort_order: 0, created_at: '2026-01-01T00:00:00Z' }],
        active_timers: [],
        habits: [
          {
            id: 'h1',
            group_id: 'g1',
            name: '健身',
            description: '每日核心训练',
            icon: 'dumbbell',
            color: '#3b5bdb',
            archived: false,
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-12-31T00:00:00Z',
            total_days: 12,
            total_logs: 18,
            done_today: true,
            recent_dots: [{ date: '2026-12-31', colors: ['#e67700'] }],
            subprojects: [
              {
                id: 's1',
                name: '俯卧撑',
                kind: 'count' as const,
                unit: '个',
                step: 20,
                target: 0,
                color: '#e67700',
                today_total: 60,
                week_total: 120,
                month_total: 400,
                year_total: 1200,
                all_total: 1200,
                log_count: 10,
              },
            ],
          },
        ],
      }),
      habitTimeline: async () => ({
        logs: [
          {
            id: 'l1',
            habit_id: 'h1',
            habit_name: '健身',
            habit_icon: 'dumbbell',
            habit_color: '#3b5bdb',
            subproject_id: 's1',
            subproject_name: '俯卧撑',
            subproject_unit: '个',
            subproject_kind: 'count' as const,
            subproject_color: '#e67700',
            date_local: '2026-12-31',
            value: 60,
            duration_sec: 0,
            note: '感觉很稳',
            logged_at: '2026-12-31T09:00:00Z',
          },
        ],
      }),
    },
  };
});

describe('HabitsPage', () => {
  it('renders habit cards with subprojects and switches to timeline', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <MemoryRouter>
            <HabitsPage />
          </MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('健身')).toBeTruthy();
    expect(screen.getByText('俯卧撑')).toBeTruthy();
    expect(screen.getByRole('tab', { name: '打卡' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '任务复盘' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '习惯统计' }));
    expect(await screen.findByText('感觉很稳')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '任务复盘' }));
    expect(screen.getByRole('button', { name: '新建' })).toBeTruthy();
  });
});
