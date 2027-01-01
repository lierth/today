import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, it, expect, vi } from 'vitest';
import type { Item } from '@today/shared';
import { ConfirmProvider } from './Confirm';
import { ItemRow } from './ItemRow';
import { useItemActions } from '@/lib/queries';

const { remove } = vi.hoisted(() => ({ remove: vi.fn().mockResolvedValue({ undo: '/restore' }) }));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, api: { remove, categories: async () => [] } };
});

const ITEM: Item = {
  id: 'task',
  title: '散步',
  date_local: '2026-12-13',
  starts_at: '2026-12-13T18:30:00+08:00',
  all_day: false,
  status: 'open',
  pinned: false,
  sort_key: 1,
  created_at: '2026-12-13T10:00:00+08:00',
  updated_at: '2026-12-13T10:00:00+08:00',
};
const open = vi.fn();
function Row({ item }: { item: Item }) {
  const actions = useItemActions();
  return <ItemRow {...actions(item, open, '2026-12-14')} />;
}
function show(item = ITEM) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmProvider>
        <Row item={item} />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => vi.clearAllMocks());

it('opens a task from its time and confirms a delete from the menu', async () => {
  const user = show();
  await user.click(screen.getByText('18:30'));
  expect(open).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();

  for (const answer of ['取消', '确认']) {
    await user.click(screen.getByLabelText('更多操作：散步'));
    await user.click(await screen.findByRole('menuitem', { name: '删除' }));
    expect(remove).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: answer }));
  }
  await waitFor(() => expect(remove).toHaveBeenCalledWith('task'));
  expect(remove).toHaveBeenCalledOnce();
});

it.each([
  [{ rrule: 'FREQ=DAILY' }, '删除这组重复事项？'],
  [{ series_id: 'master' }, '只删除这一次？'],
])('distinguishes recurring deletion scope for %o', async (fields, title) => {
  const user = show({ ...ITEM, ...fields });
  await user.click(screen.getByLabelText('更多操作：散步'));
  expect(screen.queryByRole('menuitem', { name: '移到明天' })).toBeNull();
  await user.click(await screen.findByRole('menuitem', { name: '删除' }));
  expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '取消' }));
  expect(remove).not.toHaveBeenCalled();
});
