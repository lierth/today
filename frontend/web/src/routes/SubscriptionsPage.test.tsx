import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Subscription, SubscriptionLog, SubscriptionsPayload } from '@today/shared';
import { ConfirmProvider } from '@/components/Confirm';
import { formatSubAmount, projectSubscriptionDates } from '@/lib/subscriptions';
import { SubscriptionsPage } from './SubscriptionsPage';

const hapticSpy = vi.hoisted(() => vi.fn());
const createSubSpy = vi.hoisted(() => vi.fn());
const updateSubSpy = vi.hoisted(() => vi.fn());
const renewSubSpy = vi.hoisted(() => vi.fn());
const deleteSubSpy = vi.hoisted(() => vi.fn());
const historySpy = vi.hoisted(() => vi.fn());
const deleteLogSpy = vi.hoisted(() => vi.fn());
const subscriptionsSpy = vi.hoisted(() => vi.fn());

const BASE_SUBS: Subscription[] = [
  {
    id: 'sub-1',
    name: 'Claude Pro',
    amount_cents: 2000,
    currency: 'USD',
    cycle: 'monthly',
    next_date: '2027-01-05',
    effective_date: '2027-01-05',
    days_delta: 3,
    remind_days_before: 3,
    auto_renew: true,
    status: 'active',
    category: 'ai',
    manage_url: 'https://claude.ai',
    renewal_count: 2,
    total_spent_cny_cents: 29000,
    last_paid_date: '2026-12-05',
  },
  {
    id: 'sub-2',
    name: '阿里云',
    amount_cents: 9900,
    currency: 'CNY',
    cycle: 'yearly',
    next_date: '2027-06-01',
    effective_date: '2027-06-01',
    days_delta: 150,
    remind_days_before: 7,
    auto_renew: false,
    status: 'active',
    category: 'cloud',
  },
  {
    id: 'sub-3',
    name: 'Spotify',
    amount_cents: 1500,
    currency: 'CNY',
    cycle: 'monthly',
    next_date: '2027-02-01',
    effective_date: '2027-02-01',
    days_delta: 30,
    remind_days_before: 3,
    auto_renew: true,
    status: 'paused',
    category: 'media',
  },
  {
    id: 'sub-4',
    name: 'Netflix',
    amount_cents: 6800,
    currency: 'HKD',
    cycle: 'monthly',
    next_date: '2026-11-01',
    effective_date: '2026-11-01',
    days_delta: -62,
    remind_days_before: 3,
    auto_renew: false,
    status: 'cancelled',
    category: 'media',
    renewal_count: 2,
    total_spent_cny_cents: 12600,
  },
];

const NETFLIX_LOGS: SubscriptionLog[] = [
  {
    id: 'log-2',
    subscription_id: 'sub-4',
    paid_date: '2026-10-01',
    amount_cents: 6800,
    currency: 'HKD',
    amount_cny_cents: 6300,
    cycle: 'monthly',
    period_start: '2026-10-01',
    period_end: '2026-11-01',
    note: '涨价后',
    created_at: '2026-10-01T00:00:00Z',
  },
  {
    id: 'log-1',
    subscription_id: 'sub-4',
    paid_date: '2026-09-01',
    amount_cents: 6800,
    currency: 'HKD',
    amount_cny_cents: 6300,
    cycle: 'monthly',
    period_start: '2026-09-01',
    period_end: '2026-10-01',
    created_at: '2026-09-01T00:00:00Z',
  },
];

const PAYLOAD: SubscriptionsPayload = {
  today: '2027-01-02',
  subscriptions: BASE_SUBS,
  summary: {
    active_count: 2,
    due_soon_count: 1,
    monthly_cny_cents: 28600,
    yearly_cny_cents: 343200,
    due_30d_cny_cents: 14500,
    due_30d_count: 1,
    next_due: BASE_SUBS[0]!,
  },
};

vi.mock('@/lib/haptics', () => ({
  haptic: (kind?: string) => hapticSpy(kind),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      subscriptions: () => subscriptionsSpy(),
      createSubscription: (body: unknown) => createSubSpy(body),
      updateSubscription: (id: string, body: unknown) => updateSubSpy(id, body),
      renewSubscription: (id: string, body?: unknown) => renewSubSpy(id, body),
      deleteSubscription: (id: string) => deleteSubSpy(id),
      subscriptionHistory: (id: string) => historySpy(id),
      deleteSubscriptionLog: (id: string, logId: string) => deleteLogSpy(id, logId),
    },
  };
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConfirmProvider>
          <SubscriptionsPage />
        </ConfirmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SubscriptionsPage', () => {
  beforeEach(() => {
    hapticSpy.mockClear();
    subscriptionsSpy.mockReset().mockResolvedValue(PAYLOAD);
    createSubSpy.mockReset().mockResolvedValue({ subscription: BASE_SUBS[0] });
    updateSubSpy.mockReset().mockResolvedValue({ subscription: BASE_SUBS[0] });
    renewSubSpy.mockReset().mockResolvedValue({
      subscription: { ...BASE_SUBS[0], effective_date: '2028-01-05', days_delta: 368 },
      log: NETFLIX_LOGS[0],
    });
    deleteSubSpy.mockReset().mockResolvedValue({ ok: true });
    historySpy.mockReset().mockResolvedValue({ logs: [] });
    deleteLogSpy.mockReset().mockResolvedValue({ ok: true });
  });

  it('renders summary metrics, history summaries, and switches status tabs', async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('¥286')).toBeTruthy();
    expect(screen.getByText('年 ¥3,432')).toBeTruthy();
    expect(screen.getByText('¥145')).toBeTruthy();
    expect(screen.getByText('1 笔')).toBeTruthy();
    expect(screen.getAllByText('Claude Pro').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('已续 2 次 · 累计 ¥290')).toBeTruthy();
    expect(screen.getByText('阿里云')).toBeTruthy();
    expect(screen.queryByText('Spotify')).toBeNull();

    await user.click(screen.getByRole('tab', { name: /即将到期/ }));
    expect(screen.getAllByText('Claude Pro').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('阿里云')).toBeNull();

    await user.click(screen.getByRole('tab', { name: /已归档/ }));
    expect(screen.getByText('Spotify')).toBeTruthy();
    expect(screen.getByText('已暂停')).toBeTruthy();
    expect(screen.getByText('Netflix')).toBeTruthy();
    expect(screen.getByText('已归档')).toBeTruthy();
    expect(screen.queryByText('阿里云')).toBeNull();
  });

  it('fills form from preset and creates subscription with cents and currency', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('¥286');
    await user.click(screen.getByRole('button', { name: '新建' }));
    await user.click(screen.getByRole('button', { name: 'ChatGPT Plus' }));
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(createSubSpy).toHaveBeenCalledTimes(1);
    });
    expect(createSubSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'ChatGPT Plus',
        amount_cents: 2000,
        currency: 'USD',
        cycle: 'monthly',
        category: 'ai',
        icon: 'chatgpt',
      }),
    );
  });

  it('picks an explicit icon and resets back to auto mode', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('¥286');
    await user.click(screen.getByRole('button', { name: '新建' }));
    await user.type(screen.getByPlaceholderText('例如：iCloud+、Claude Pro'), 'My Service');
    await user.type(screen.getByPlaceholderText('0.00'), '18');

    // Pick explicit icon from popover
    await user.click(screen.getByRole('button', { name: '选择订阅图标' }));
    await user.type(screen.getByLabelText('搜索图标'), 'github');
    await user.click(screen.getByRole('button', { name: 'GitHub' }));

    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(createSubSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'My Service',
          icon: 'github',
        }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Reset back to auto ('')
    createSubSpy.mockClear();
    await user.click(screen.getByRole('button', { name: '新建' }));
    await user.click(screen.getByRole('button', { name: 'ChatGPT Plus' }));
    await user.click(screen.getByRole('button', { name: '选择订阅图标' }));
    await user.click(screen.getByRole('button', { name: '自动' }));
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(createSubSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'ChatGPT Plus',
          icon: '',
        }),
      );
    });
  });

  it('preserves unknown icon key on edit unless user explicitly picks auto', async () => {
    const user = userEvent.setup();
    const unknownSub: Subscription = {
      ...BASE_SUBS[1]!,
      id: 'sub-unknown',
      name: 'Legacy Plan',
      icon: 'legacy-unknown-icon',
    };
    subscriptionsSpy.mockResolvedValue({
      ...PAYLOAD,
      subscriptions: [unknownSub],
    });
    renderPage();

    await user.click(await screen.findByText('Legacy Plan'));
    const nameInput = screen.getByDisplayValue('Legacy Plan');
    await user.clear(nameInput);
    await user.type(nameInput, 'Legacy Plan Updated');
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(updateSubSpy).toHaveBeenCalledWith(
        'sub-unknown',
        expect.objectContaining({
          name: 'Legacy Plan Updated',
          icon: 'legacy-unknown-icon',
        }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    updateSubSpy.mockClear();
    await user.click(screen.getByText('Legacy Plan'));
    await user.click(screen.getByRole('button', { name: '选择订阅图标' }));
    await user.click(screen.getByRole('button', { name: '自动' }));
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(updateSubSpy).toHaveBeenCalledWith(
        'sub-unknown',
        expect.objectContaining({
          icon: '',
        }),
      );
    });
  });

  it('opens renew modal, edits amount/cycle/note, and submits renewal payload', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('¥286');
    const renewButtons = screen.getAllByRole('button', { name: '续费' });
    await user.click(renewButtons[0]!);

    expect(await screen.findByText('记录本次续费')).toBeTruthy();
    const amountInput = screen.getByLabelText('金额');
    await user.clear(amountInput);
    await user.type(amountInput, '199');

    await user.click(screen.getByRole('combobox', { name: '计费周期' }));
    await user.click(await screen.findByRole('option', { name: '每年' }));

    await user.type(screen.getByPlaceholderText('备注（可选，如：涨价、年付优惠）'), '年付优惠');
    await user.click(screen.getByRole('button', { name: '确认续费' }));

    await waitFor(() => {
      expect(renewSubSpy).toHaveBeenCalledWith(
        'sub-1',
        expect.objectContaining({
          paid_date: '2027-01-02',
          amount_cents: 19900,
          currency: 'USD',
          cycle: 'yearly',
          note: '年付优惠',
        }),
      );
    });
    expect(hapticSpy).toHaveBeenCalledWith('success');
  });

  it('archives subscription from menu, views history in archived tab, and confirms delete', async () => {
    const user = userEvent.setup();
    historySpy.mockResolvedValue({ logs: NETFLIX_LOGS });
    renderPage();

    await screen.findByText('¥286');
    const moreButtons = screen.getAllByRole('button', { name: /更多：Claude Pro/ });
    await user.click(moreButtons[0]!);
    await user.click(await screen.findByRole('menuitem', { name: '归档（停止续费）' }));

    await waitFor(() => {
      expect(updateSubSpy).toHaveBeenCalledWith('sub-1', { status: 'cancelled' });
    });

    await user.click(screen.getByRole('tab', { name: /已归档/ }));
    await user.click(screen.getByText('Netflix'));

    expect(await screen.findByText('续费历史 · 2')).toBeTruthy();
    expect(screen.getByText('累计 ¥126')).toBeTruthy();
    expect(screen.getByText('涨价后')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '取消' }));

    await user.click(screen.getByRole('tab', { name: /生效中/ }));
    await user.click(screen.getAllByRole('button', { name: /更多：Claude Pro/ })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: '删除' }));

    expect(await screen.findByText('删除「Claude Pro」？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => {
      expect(deleteSubSpy).toHaveBeenCalledWith('sub-1');
    });
  });

  it('hides exchange rate button when all active subscriptions are CNY', async () => {
    subscriptionsSpy.mockResolvedValue({
      ...PAYLOAD,
      subscriptions: [BASE_SUBS[1]!],
      fx_rates: { USD: 6.68, JPY: 0.0412 },
      fx_updated_at: '2027-01-02T04:00:00Z',
      fx_source: 'er-api',
    });
    renderPage();

    await screen.findByText('¥286');
    expect(screen.queryByRole('button', { name: '查看折算汇率' })).toBeNull();
  });

  it('shows only used foreign currency rates with live date and fallback state', async () => {
    const user = userEvent.setup();
    const jpySub: Subscription = {
      ...BASE_SUBS[1]!,
      id: 'sub-jpy',
      name: 'JP Cloud',
      currency: 'JPY',
      amount_cents: 100000,
    };
    subscriptionsSpy.mockResolvedValue({
      ...PAYLOAD,
      subscriptions: [BASE_SUBS[0]!, jpySub],
      fx_rates: { USD: 6.68, JPY: 0.0412, EUR: 7.85, HKD: 0.85 },
      fx_updated_at: '2027-01-02T04:00:00Z',
      fx_source: 'er-api',
    });
    const { unmount } = renderPage();

    await screen.findByText('¥286');
    await user.click(screen.getByRole('button', { name: '查看折算汇率' }));

    expect(await screen.findByText('1 USD')).toBeTruthy();
    expect(screen.getByText('¥6.68')).toBeTruthy();
    expect(screen.getByText('100 JPY')).toBeTruthy();
    expect(screen.getByText('¥4.12')).toBeTruthy();
    expect(screen.getByText('每日汇率')).toBeTruthy();
    expect(screen.getByText('2027-01-02')).toBeTruthy();
    expect(screen.queryByText(/EUR/)).toBeNull();
    expect(screen.queryByText(/HKD/)).toBeNull();
    unmount();

    subscriptionsSpy.mockResolvedValue({
      ...PAYLOAD,
      subscriptions: [BASE_SUBS[0]!],
      fx_rates: { USD: 6.7 },
      fx_updated_at: '',
      fx_source: 'fallback',
    });
    renderPage();

    await screen.findByText('¥286');
    await user.click(screen.getByRole('button', { name: '查看折算汇率' }));

    expect(await screen.findByText('1 USD')).toBeTruthy();
    expect(screen.getByText('¥6.70')).toBeTruthy();
    const fallbackEl = screen.getByText('离线参考');
    const popover = fallbackEl.closest('[data-slot="popover-content"]')!;
    expect(popover.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe('subscription helpers', () => {
  it('formats amounts and projects renewal dates with cycle caps and month clamping', () => {
    expect(formatSubAmount(2000, 'USD')).toBe('$20');
    expect(formatSubAmount(1999, 'CNY')).toBe('¥19.99');

    const monthlyClamped: Subscription = {
      ...BASE_SUBS[0]!,
      effective_date: '2027-01-31',
      cycle: 'monthly',
    };
    expect(projectSubscriptionDates(monthlyClamped, '2026-01-01', '2028-12-31')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);

    const yearlySub: Subscription = {
      ...BASE_SUBS[1]!,
      effective_date: '2027-06-01',
      cycle: 'yearly',
    };
    expect(projectSubscriptionDates(yearlySub, '2026-01-01', '2028-12-31')).toEqual([
      '2027-06-01',
      '2028-06-01',
    ]);

    expect(projectSubscriptionDates(BASE_SUBS[2]!, '2026-01-01', '2028-12-31')).toEqual([]);
  });
});
