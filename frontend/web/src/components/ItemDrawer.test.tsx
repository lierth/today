import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@today/shared';
import { ConfirmProvider } from './Confirm';
import { ItemDrawer } from './ItemDrawer';

const { mutateAsync } = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      day: async () => ({ key: '2026-11-24' }),
      categories: async () => [],
      item: async () => ({ rrule: 'FREQ=WEEKLY' }),
    },
  };
});
vi.mock('@/lib/queries', () => ({
  keys: {
    day: ['day'],
    item: (id: string) => ['item', id],
    categories: ['categories'],
    tags: ['tags'],
  },
  usePatchItem: () => ({ mutateAsync, isPending: false }),
  useDeleteItem: () => ({ mutate: vi.fn(), isPending: false }),
  useSetItemStatus: () => ({ mutate: vi.fn(), isPending: false }),
  useStartFocus: () => ({ mutate: vi.fn(), isPending: false }),
  useTags: () => ({ data: [] }),
  useRefreshLists: () => async () => {},
}));

const ITEM: Item = {
  id: 'note-race',
  title: '原标题',
  description: '原备注',
  all_day: true,
  date_local: '2026-11-24',
  status: 'open',
  pinned: false,
  sort_key: 1,
  created_at: '2026-11-24T08:00:00Z',
  updated_at: '2026-11-24T08:00:00Z',
};

function renderDrawer(item: Item, onClose: (nextId?: string) => void = () => {}) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['item', item.id], item);
  render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <ItemDrawer id={item.id} onClose={onClose} />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
  return client;
}

describe('ItemDrawer', () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue({});
  });

  it('keeps local draft without autosaving and commits all edits on Save', async () => {
    const client = renderDrawer(ITEM);
    const user = userEvent.setup();
    const title = screen.getByRole('textbox', { name: '标题' });
    const note = screen.getByRole('textbox', { name: '备注' });
    await user.clear(title);
    await user.type(title, '新标题');
    await user.clear(note);
    await user.type(note, '不能丢失的新备注');
    expect(mutateAsync).not.toHaveBeenCalled();

    // Background refresh does not clobber local draft
    act(() => client.setQueryData(['item', ITEM.id], { ...ITEM, title: '远端标题' }));
    expect((title as HTMLInputElement).value).toBe('新标题');
    expect((note as HTMLTextAreaElement).value).toBe('不能丢失的新备注');

    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        id: ITEM.id,
        patch: { title: '新标题', description: '不能丢失的新备注' },
      }),
    );
  });

  it('saves this occurrence before opening the series, and stays put on failure', async () => {
    const onClose = vi.fn();
    renderDrawer({ ...ITEM, series_id: 'weekly' }, onClose);
    const user = userEvent.setup();
    expect(screen.queryByLabelText('重复')).toBeNull();
    expect(screen.queryByLabelText('选择日期')).toBeNull();
    const open = screen.getByRole('button', { name: '编辑整组' });
    await user.type(screen.getByLabelText('备注'), '（单次）');
    mutateAsync.mockRejectedValueOnce(new Error('网络连接中断'));
    await user.click(open);
    expect((await screen.findByRole('alert')).textContent).toBe('网络连接中断');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(open);
    await waitFor(() => expect(onClose).toHaveBeenCalledWith('weekly'));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: ITEM.id,
      patch: { description: '原备注（单次）' },
    });
  });

  it('keeps the drawer and draft open when saving fails', async () => {
    const onClose = vi.fn();
    renderDrawer(ITEM, onClose);
    const user = userEvent.setup();
    const note = screen.getByRole('textbox', { name: '备注' });
    await user.clear(note);
    await user.type(note, '断网也要保留');
    mutateAsync.mockRejectedValueOnce(new Error('网络连接中断'));
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect((await screen.findByRole('alert')).textContent).toBe('网络连接中断');
    expect(onClose).not.toHaveBeenCalled();
    expect((note as HTMLTextAreaElement).value).toBe('断网也要保留');
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('guards Escape dismissal when dirty and discards immediately on Cancel', async () => {
    const onClose = vi.fn();
    renderDrawer(ITEM, onClose);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: '备注' }), '改动');

    await user.keyboard('{Escape}');
    expect(await screen.findByText('放弃未保存的改动？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).not.toHaveBeenCalled();

    // Footer Cancel discards directly without prompt
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('uses unified 4-way priority and quadrant selector', async () => {
    const onClose = vi.fn();
    renderDrawer(ITEM, onClose);
    const user = userEvent.setup();
    const group = screen.getByRole('radiogroup', { name: '优先级与象限' });
    expect(group.querySelectorAll('[role="radio"]').length).toBe(4);
    await user.click(screen.getByRole('radio', { name: /Q1 高/ }));
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        id: ITEM.id,
        patch: { priority: 3, important: true, urgent: true },
      }),
    );
  });
});
