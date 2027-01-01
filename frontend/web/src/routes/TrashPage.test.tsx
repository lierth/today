import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '@/components/Confirm';
import TrashPage from './TrashPage';

const mocks = vi.hoisted(() => ({
  trash: vi.fn(),
  settings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      trash: mocks.trash,
      settings: mocks.settings,
      updateSettings: mocks.updateSettings,
      restore: vi.fn(),
      deleteForever: vi.fn(),
    },
  };
});

describe('TrashPage skeleton state and retention selector', () => {
  beforeEach(() => {
    mocks.trash.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.settings.mockReset().mockResolvedValue({ settings: {}, zones: ['Asia/Shanghai'] });
    mocks.updateSettings.mockReset().mockResolvedValue({ ok: true });
  });

  it('shows shimmer skeleton while loading instead of flashing empty state', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <TrashPage />
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('status', { name: '正在加载列表' })).toBeTruthy();
    expect(screen.queryByText('回收站是空的')).toBeNull();
  });

  it('displays default 14-day retention and updates trash_keep_days when changed', async () => {
    mocks.trash.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <TrashPage />
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    const trigger = await screen.findByRole('combobox', { name: '回收站保留天数' });
    expect(trigger.textContent).toContain('保留 14 天');
    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: '保留 30 天' }));
    expect(mocks.updateSettings).toHaveBeenCalledWith({ trash_keep_days: '30' });
  });

  it('computes item permanent delete date using configured trash_keep_days', async () => {
    const deletedAt = '2026-12-01T10:00:00Z';
    const expected14d = new Date(new Date(deletedAt).getTime() + 14 * 86400000).toLocaleString(
      'zh-CN',
      { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    );
    const wrong3d = new Date(new Date(deletedAt).getTime() + 3 * 86400000).toLocaleString(
      'zh-CN',
      { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    );
    mocks.settings.mockResolvedValue({
      settings: { trash_keep_days: '14' },
      zones: ['Asia/Shanghai'],
    });
    mocks.trash.mockResolvedValue([
      {
        id: 'tr1',
        title: '过期任务',
        status: 'open',
        all_day: true,
        date_local: '2026-12-01',
        pinned: false,
        sort_key: 1,
        deleted_at: deletedAt,
        created_at: deletedAt,
        updated_at: deletedAt,
      },
    ]);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <TrashPage />
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(new RegExp(expected14d))).toBeTruthy();
    expect(screen.queryByText(new RegExp(wrong3d))).toBeNull();
  });
});
