import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@today/shared';
import { isoDate, tomorrow } from '@/lib/schedule';
import { ItemActionSheet } from './ItemActionSheet';

const patchMock = vi.hoisted(() => vi.fn());
const setStatusMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      categories: async () => [{ id: 'c1', name: '工作' }],
      patch: (...args: unknown[]) => patchMock(...args),
      setStatus: (...args: unknown[]) => setStatusMock(...args),
    },
  };
});

const ITEM: Item = {
  id: 'm1',
  title: '整理季度总结',
  status: 'open',
  all_day: true,
  date_local: '2026-12-31',
  pinned: false,
  sort_key: 1,
  created_at: '',
  updated_at: '',
};

function show(onDelete = vi.fn(), onOpenChange = vi.fn(), openedByLongPress = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ItemActionSheet
        item={ITEM}
        open
        onOpenChange={onOpenChange}
        onDelete={onDelete}
        openedByLongPress={openedByLongPress}
      />
    </QueryClientProvider>,
  );
}

describe('ItemActionSheet', () => {
  beforeEach(() => {
    patchMock.mockReset().mockResolvedValue({ item: ITEM });
    setStatusMock.mockReset().mockResolvedValue({ ...ITEM, status: 'cancelled' });
  });

  it('patches date to tomorrow and updates priority via quick grid buttons', async () => {
    const tomorrowKey = tomorrow(isoDate(new Date()));
    const onOpenChange = vi.fn();
    show(vi.fn(), onOpenChange);

    fireEvent.click(screen.getByRole('button', { name: '明天' }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith('m1', { date: tomorrowKey, inbox: false }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: '高' }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith('m1', {
        important: true,
        urgent: true,
        priority: 3,
      }),
    );
  });

  it('cancels the item via the abandon action', async () => {
    const onOpenChange = vi.fn();
    show(vi.fn(), onOpenChange);

    fireEvent.click(screen.getByRole('button', { name: '放弃' }));
    await waitFor(() => expect(setStatusMock).toHaveBeenCalledWith('m1', 'cancelled'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('guards against accidental clicks and outside dismiss within 420ms after long press', async () => {
    let now = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const onOpenChange = vi.fn();
    const onDelete = vi.fn();
    try {
      show(onDelete, onOpenChange, true);

      // Inside 420ms protection window: button click and Escape/outside close are ignored.
      now = 1200;
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(onDelete).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();

      // After 420ms protection window: actions work normally.
      now = 1450;
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
      expect(onDelete).toHaveBeenCalledWith(ITEM);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      perfSpy.mockRestore();
    }
  });
});
