import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmProvider } from '@/components/Confirm';
import InboxPage from './InboxPage';

const patch = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      inbox: async () => ({
        items: [
          {
            id: 'i1',
            title: '整理报销',
            all_day: true,
            date_local: '',
            inbox: true,
            status: 'open',
            pinned: false,
            sort_key: 1,
            created_at: '',
            updated_at: '',
          },
          {
            id: 'i2',
            title: '订机票',
            all_day: true,
            date_local: '',
            inbox: true,
            status: 'open',
            pinned: false,
            sort_key: 2,
            created_at: '',
            updated_at: '',
          },
        ],
      }),
      categories: async () => [],
      patch: (...args: unknown[]) => patch(...args),
      remove: vi.fn().mockResolvedValue({ undo: '/u' }),
    },
  };
});

beforeEach(() => {
  patch.mockReset().mockResolvedValue({});
});

describe('InboxPage bulk triage', () => {
  it('selects multiple items and schedules them to today in one click', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ConfirmProvider>
            <MemoryRouter>
              <InboxPage />
            </MemoryRouter>
          </ConfirmProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const user = userEvent.setup();
    await screen.findByText('整理报销');
    await user.click(screen.getByRole('button', { name: '批量整理' }));
    await user.click(screen.getByRole('button', { name: '全选' }));
    expect(screen.getByText('已选 2 项')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '排到今天' }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch).toHaveBeenCalledWith('i1', expect.objectContaining({ inbox: false }));
    expect(patch).toHaveBeenCalledWith('i2', expect.objectContaining({ inbox: false }));
  });
});
