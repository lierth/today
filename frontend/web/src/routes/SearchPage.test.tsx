import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import SearchPage from './SearchPage';

const search = vi.fn();
const habits = vi.fn();
const days = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      categories: async () => [],
      tags: async () => [{ id: 't-urgent', name: '加急', color: '#c63f1e' }],
      search: (...args: unknown[]) => search(...args),
      habits: (...args: unknown[]) => habits(...args),
      days: () => days(),
    },
  };
});

beforeEach(() => {
  search.mockReset().mockResolvedValue({ groups: [], query: '', more: false });
  habits.mockReset().mockResolvedValue({ today: '', groups: [], habits: [], active_timers: [] });
  days.mockReset().mockResolvedValue({ today: '', events: [] });
});

describe('SearchPage exact tag filter', () => {
  it('reads ?tag= from URL and calls api.search with tag param', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={['/search?tag=t-urgent']}>
            <SearchPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(search).toHaveBeenCalledWith('', {
        category: '',
        tag: 't-urgent',
        status: '',
        offset: '',
      }),
    );
    expect(screen.getByRole('combobox', { name: '筛选标签' })).toBeTruthy();
  });

  it('includes matching habits and days when searching by keyword', async () => {
    habits.mockResolvedValue({
      today: '2026-12-31',
      groups: [],
      habits: [{ id: 'h-1', name: '每日喝水', description: '', done_today: false }],
      active_timers: [],
    });
    days.mockResolvedValue({
      today: '2026-12-31',
      events: [
        { id: 'd-1', title: '喝水挑战周年', kind: 'countup', target_date: '2026-01-01', notes: '' },
      ],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={['/search?q=喝水']}>
            <SearchPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('每日喝水')).toBeTruthy();
    expect(await screen.findByText('喝水挑战周年')).toBeTruthy();
  });
});
