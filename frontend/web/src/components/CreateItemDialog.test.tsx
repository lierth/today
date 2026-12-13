import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, it, expect, vi } from 'vitest';
import { CreateItemDialog } from './CreateItemDialog';

const { create, saveCategory, parse } = vi.hoisted(() => ({
  create: vi.fn(),
  saveCategory: vi.fn(),
  parse: vi.fn(),
}));
vi.mock('@/lib/api', () => ({
  api: {
    categories: async () => [],
    day: async () => ({ key: '2026-12-13' }),
    parse,
    create,
    saveCategory,
  },
}));
vi.mock('@/lib/queries', () => ({ keys: { day: ['day'] }, useRefreshLists: () => async () => {} }));

beforeEach(() => {
  create.mockReset().mockResolvedValue({});
  parse.mockReset().mockImplementation(async (title: string) => ({ title }));
  saveCategory.mockReset().mockResolvedValue({ id: 'work', name: '工作' });
});
function show() {
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CreateItemDialog open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
  return user;
}
it('creates a category inside the task dialog without submitting the task', async () => {
  const user = show();
  await user.type(screen.getByRole('textbox', { name: '事项标题' }), '阅读');
  await user.click(screen.getByRole('button', { name: '新建分类' }));
  expect(create).not.toHaveBeenCalled();
  await user.type(screen.getByRole('textbox', { name: '分类名称' }), '工作');
  await user.click(screen.getByRole('button', { name: /^创建$/ }));
  await waitFor(() => expect(saveCategory).toHaveBeenCalledWith('', '工作'));
  expect(create).not.toHaveBeenCalled();
});

it('previews the detected schedule and keeps an explicit all-day override', async () => {
  const user = show();
  parse.mockResolvedValue({ title: '读书', date: '2026-12-14', time: '15:00' });
  await user.type(screen.getByLabelText('事项标题'), '明天 下午3点 读书');
  expect(await screen.findByText('15:00')).toBeTruthy();
  expect(screen.getByLabelText('选择日期').textContent).toContain('明天');
  await user.click(screen.getByLabelText('选择时间'));
  await user.click(screen.getByRole('button', { name: '设为全天' }));
  await user.click(screen.getByRole('button', { name: '添加' }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '读书',
        date: '2026-12-14',
        time: '',
        parsed: true,
      }),
    ),
  );
});

it('keeps the last input when parsing fails and parses it again on retry', async () => {
  const user = show();
  parse.mockRejectedValue(new Error('连接失败'));
  const title = screen.getByLabelText('事项标题') as HTMLInputElement;
  await user.type(title, '明天 买咖啡{Enter}');
  expect((await screen.findByRole('alert')).textContent).toBe('连接失败');
  expect(title.value).toBe('明天 买咖啡');
  expect(create).not.toHaveBeenCalled();
  parse.mockResolvedValue({ title: '买咖啡', date: '2026-12-14' });
  await user.click(screen.getByRole('button', { name: '添加' }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: '买咖啡', date: '2026-12-14' }),
    ),
  );
  expect(create).toHaveBeenCalledOnce();
});
