import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { TodayPage } from './TodayPage';

const checkinHabit = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      today: async () => ({
        day: { key: '2026-12-31', label: '12月31日', weekday: '周四', lunar: '腊月初三' },
        done: 2,
        total: 4,
        weather: '北京·晴·2级·4~12°C',
        items: [],
        carried: [],
      }),
      devices: async () => ({ devices: [] }),
      categories: async () => [],
      subscriptions: async () => ({
        today: '2026-12-31',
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
      days: async () => ({
        today: '2026-12-31',
        events: [
          {
            id: 'd-1',
            title: '在一起',
            kind: 'countup',
            target_date: '2025-01-01',
            pinned: true,
            done: false,
            days_delta: -364,
          },
          {
            id: 'd-2',
            title: '交房租',
            kind: 'countdown',
            target_date: '2027-01-03',
            pinned: false,
            done: false,
            days_delta: 3,
          },
          {
            id: 'd-3',
            title: '第三条不应展示',
            kind: 'countdown',
            target_date: '2027-01-04',
            pinned: false,
            done: false,
            days_delta: 4,
          },
        ],
      }),
      habits: async () => ({
        today: '2026-12-31',
        groups: [],
        active_timers: [],
        habits: [
          {
            id: 'h-water',
            name: '喝水',
            icon: 'droplets',
            color: '#3652cc',
            done_today: false,
            subprojects: [{ id: 's-1', name: '杯', kind: 'count', unit: '杯', step: 1 }],
          },
        ],
      }),
      checkinHabit,
    },
  };
});

describe('TodayPage accessibility & ruler', () => {
  it('renders a semantic h1, 16 ruler ticks, up to 2 day pills, and one-click simple checkin', async () => {
    checkinHabit.mockResolvedValueOnce({ logs: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter>
            <TodayPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const ruler = await screen.findByLabelText('已完成 50%');
    expect(ruler.querySelectorAll('span').length).toBe(16);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toContain('31');

    expect(await screen.findByText('在一起')).toBeTruthy();
    expect(screen.getByText('交房租')).toBeTruthy();
    expect(screen.queryByText('第三条不应展示')).toBeNull();

    await userEvent.setup().click(await screen.findByRole('button', { name: '喝水' }));
    await waitFor(() =>
      expect(checkinHabit).toHaveBeenCalledWith('h-water', {
        date_local: '2026-12-31',
        entries: [{ subproject_id: 's-1', value: 1 }],
      }),
    );
  });

  it('folds completed items by default and shows all-done summary when no open items remain', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(['today'], {
      day: { key: '2026-12-31', label: '12月31日', weekday: '周四' },
      done: 1,
      total: 1,
      items: [
        {
          id: 'done-1',
          title: '已完成任务A',
          status: 'done',
          all_day: true,
          date_local: '2026-12-31',
          pinned: false,
          sort_key: 1,
          created_at: '',
          updated_at: '',
        },
      ],
      carried: [],
    });

    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter>
            <TodayPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(/上午就把今日清零了|今日待办已全部完成|今日圆满收工/),
    ).toBeTruthy();
    expect(screen.getByText('完成 1 项')).toBeTruthy();
    const toggleBtn = screen.getByRole('button', { name: '已完成 · 1' });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    await userEvent.setup().click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('已完成任务A')).toBeTruthy();
  });

  it('excludes cancelled items from e-ink preview and distinguishes done vs cancelled counts', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(['today'], {
      day: { key: '2026-12-31', label: '12月31日', weekday: '周四' },
      done: 1,
      total: 1,
      items: [
        {
          id: 'done-1',
          title: '已完成项',
          status: 'done',
          all_day: true,
          date_local: '2026-12-31',
          pinned: false,
          sort_key: 1,
          created_at: '',
          updated_at: '',
        },
        {
          id: 'cancel-1',
          title: '已放弃项不应上屏',
          status: 'cancelled',
          all_day: true,
          date_local: '2026-12-31',
          pinned: false,
          sort_key: 2,
          created_at: '',
          updated_at: '',
        },
      ],
      carried: [],
    });

    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter>
            <TodayPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('未绑定')).toBeTruthy();
    expect(screen.getByText('双栏台历')).toBeTruthy();
    expect(screen.queryByText(/□ 已放弃项不应上屏/)).toBeNull();
    expect(screen.getByRole('button', { name: '已完成 1 · 已放弃 1' })).toBeTruthy();
  });
});
