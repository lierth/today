import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Item } from '@today/shared';
import { ItemContextMenu } from './ItemContextMenu';

const patchMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      categories: async () => [{ id: 'c1', name: '工作' }],
      patch: (...args: unknown[]) => patchMock(...args),
    },
  };
});

const SAMPLE_ITEM: Item = {
  id: 'it-1',
  title: '写周报',
  all_day: true,
  date_local: '2026-12-31',
  status: 'open',
  pinned: false,
  priority: 1,
  important: false,
  urgent: true,
  sort_key: 1,
  created_at: '2026-12-31T00:00:00Z',
  updated_at: '2026-12-31T00:00:00Z',
};

function renderMenu(onClose = vi.fn(), onOpen = vi.fn(), onDelete = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ItemContextMenu
        state={{ item: SAMPLE_ITEM, x: 120, y: 160 }}
        onClose={onClose}
        onOpen={onOpen}
        onDelete={onDelete}
      />
    </QueryClientProvider>,
  );
  return { onClose, onOpen, onDelete };
}

describe('ItemContextMenu', () => {
  beforeEach(() => {
    patchMock.mockReset();
    patchMock.mockResolvedValue({ item: SAMPLE_ITEM });
  });

  it('patches date and priority via quick icon buttons and closes menu', async () => {
    const { onClose } = renderMenu();

    fireEvent.click(screen.getByRole('button', { name: '优先级高' }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith('it-1', {
        priority: 3,
        important: true,
        urgent: true,
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '清除日期' }));
    await waitFor(() => expect(patchMock).toHaveBeenCalledWith('it-1', { date: '', inbox: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes on Escape and triggers delete action', () => {
    const { onClose, onDelete } = renderMenu();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
