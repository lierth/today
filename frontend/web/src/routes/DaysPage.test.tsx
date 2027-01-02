import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '@/components/Confirm';
import { DaysPage } from './DaysPage';

const mocks = vi.hoisted(() => ({
  dayHistory: vi.fn(),
  resetDayEvent: vi.fn(),
  completeDayEvent: vi.fn(),
  deleteDayEventLog: vi.fn(),
}));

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
        today: '2027-01-02',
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
          {
            id: 'd3',
            title: '早睡打卡',
            kind: 'countup' as const,
            target_date: '2026-12-23',
            repeat_rule: 'none' as const,
            icon: 'heart',
            color: '',
            pinned: false,
            remind_days_before: -1,
            done: false,
            notes: '',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            days_delta: 10,
            history_count: 2,
            best_days: 18,
            last_duration_days: 10,
            last_logged_date: '2026-12-23',
          },
          {
            id: 'd4',
            title: '交房租',
            kind: 'countdown' as const,
            target_date: '2027-01-02',
            next_date: '2027-01-02',
            repeat_rule: 'monthly' as const,
            icon: 'calendar',
            color: '',
            pinned: false,
            remind_days_before: 1,
            done: false,
            notes: '',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            days_delta: 0,
            history_count: 1,
            last_logged_date: '2026-12-02',
          },
          {
            id: 'd5',
            title: '考试截止',
            kind: 'countdown' as const,
            target_date: '2027-02-01',
            next_date: '2027-02-01',
            repeat_rule: 'none' as const,
            icon: 'calendar',
            color: '',
            pinned: false,
            remind_days_before: 1,
            done: false,
            notes: '',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            days_delta: 30,
          },
        ],
      }),
      dayHistory: (...args: unknown[]) => mocks.dayHistory(...args),
      resetDayEvent: (...args: unknown[]) => mocks.resetDayEvent(...args),
      completeDayEvent: (...args: unknown[]) => mocks.completeDayEvent(...args),
      deleteDayEventLog: (...args: unknown[]) => mocks.deleteDayEventLog(...args),
    },
  };
});

function renderDaysPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <MemoryRouter>
          <DaysPage />
        </MemoryRouter>
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe('DaysPage', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mocks.dayHistory.mockReset();
    mocks.resetDayEvent.mockReset();
    mocks.completeDayEvent.mockReset();
    mocks.deleteDayEventLog.mockReset();
    mocks.dayHistory.mockResolvedValue({ logs: [] });
  });

  it('renders only memorial and subscriptions tabs, hides bucket items, and opens new forms', async () => {
    renderDaysPage();

    expect(await screen.findByText('新年假期')).toBeTruthy();
    expect(screen.queryByText('去冰岛看极光')).toBeNull();
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual(['节点', '订阅']);
    expect(screen.queryByRole('tab', { name: '心愿' })).toBeNull();
    expect(screen.queryByText('人生清单')).toBeNull();

    const createButtons = screen.getAllByRole('button', { name: '新建' });
    expect(createButtons.length).toBe(1);
    fireEvent.click(createButtons[0]!);
    expect(await screen.findByRole('tab', { name: '倒数日' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '正数日' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '人生清单' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    fireEvent.click(screen.getByRole('tab', { name: '订阅' }));
    expect(await screen.findByText('月均支出')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '新建' }));
    expect(await screen.findByText('新建订阅')).toBeTruthy();
  });

  it('shows countup history summary, history list, and resets streak', async () => {
    mocks.dayHistory.mockResolvedValue({
      logs: [
        {
          id: 'l2',
          event_id: 'd3',
          kind: 'reset',
          started_date: '2026-12-13',
          ended_date: '2026-12-23',
          duration_days: 10,
          note: '熬夜破功',
          created_at: '2026-12-23T00:00:00Z',
        },
        {
          id: 'l1',
          event_id: 'd3',
          kind: 'reset',
          started_date: '2026-11-25',
          ended_date: '2026-12-13',
          duration_days: 18,
          created_at: '2026-12-13T00:00:00Z',
        },
      ],
    });
    mocks.resetDayEvent.mockResolvedValue({
      event: {
        id: 'd3',
        title: '早睡打卡',
        kind: 'countup',
        target_date: '2027-01-02',
        repeat_rule: 'none',
        icon: 'heart',
        color: '',
        pinned: false,
        remind_days_before: -1,
        done: false,
        notes: '',
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2027-01-02T00:00:00Z',
        days_delta: 0,
        history_count: 3,
        best_days: 18,
        last_duration_days: 10,
        last_logged_date: '2027-01-02',
      },
      log: {
        id: 'l3',
        event_id: 'd3',
        kind: 'reset',
        started_date: '2026-12-23',
        ended_date: '2027-01-02',
        duration_days: 10,
        note: '加班',
        created_at: '2027-01-02T00:00:00Z',
      },
    });

    renderDaysPage();

    expect(await screen.findByText('上次 10 天 · 最长 18 天')).toBeTruthy();
    fireEvent.click(screen.getByText('早睡打卡'));

    expect(await screen.findByRole('button', { name: '重新开始（从今天重计）' })).toBeTruthy();
    expect(await screen.findByText('历史记录 · 2')).toBeTruthy();
    expect(screen.getByText('熬夜破功')).toBeTruthy();
    expect(screen.getByText('最长')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('备注原因（可选，如：熬夜破功）'), {
      target: { value: '加班' },
    });
    fireEvent.click(screen.getByRole('button', { name: '重新开始（从今天重计）' }));

    await waitFor(() => {
      expect(mocks.resetDayEvent).toHaveBeenCalledWith('d3', { note: '加班' });
    });
  });

  it('completes recurring countdown cycle from edit modal', async () => {
    mocks.dayHistory.mockResolvedValue({
      logs: [
        {
          id: 'c1',
          event_id: 'd4',
          kind: 'cycle',
          started_date: '2026-12-02',
          ended_date: '2026-12-02',
          duration_days: 0,
          created_at: '2026-12-02T00:00:00Z',
        },
      ],
    });
    mocks.completeDayEvent.mockResolvedValue({
      event: {
        id: 'd4',
        title: '交房租',
        kind: 'countdown',
        target_date: '2027-02-02',
        next_date: '2027-02-02',
        repeat_rule: 'monthly',
        icon: 'calendar',
        color: '',
        pinned: false,
        remind_days_before: 1,
        done: false,
        notes: '',
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2027-01-02T00:00:00Z',
        days_delta: 31,
        history_count: 2,
        last_logged_date: '2027-01-02',
      },
      log: {
        id: 'c2',
        event_id: 'd4',
        kind: 'cycle',
        started_date: '2027-01-02',
        ended_date: '2027-01-02',
        duration_days: 31,
        note: '已转账',
        created_at: '2027-01-02T00:00:00Z',
      },
    });

    renderDaysPage();

    expect(await screen.findByText('上次完成 2026-12-02 · 共 1 次')).toBeTruthy();
    fireEvent.click(screen.getByText('交房租'));

    expect(await screen.findByRole('button', { name: '完成本轮并顺延' })).toBeTruthy();
    expect(await screen.findByText('2026-12-02 完成')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('备注本轮完成情况（可选）'), {
      target: { value: '已转账' },
    });
    fireEvent.click(screen.getByRole('button', { name: '完成本轮并顺延' }));

    await waitFor(() => {
      expect(mocks.completeDayEvent).toHaveBeenCalledWith('d4', { note: '已转账' });
    });
  });

  it('hides round actions and history section for one-time countdowns', async () => {
    renderDaysPage();

    expect(await screen.findByText('考试截止')).toBeTruthy();
    fireEvent.click(screen.getByText('考试截止'));

    expect(await screen.findByDisplayValue('考试截止')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重新开始（从今天重计）' })).toBeNull();
    expect(screen.queryByRole('button', { name: '完成本轮并顺延' })).toBeNull();
    expect(screen.queryByText(/历史记录 ·/)).toBeNull();
    expect(mocks.dayHistory).not.toHaveBeenCalled();
  });
});
