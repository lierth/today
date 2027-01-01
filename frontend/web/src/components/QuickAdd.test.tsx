import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { QuickAdd } from './QuickAdd';
import { TooltipProvider } from '@/components/ui/tooltip';
import { isoDate, tomorrow } from '@/lib/schedule';
import type { QuickAddResult } from '@today/shared';

const parse = vi.fn<(raw: string) => Promise<QuickAddResult>>();
const create = vi.fn<(draft: unknown) => Promise<unknown>>();
const tagsMock = vi.fn(async () => [{ id: 't1', name: '工作', color: '#3250d2' }]);
const createTagMock = vi.fn(async (name: string) => ({ id: 't-new', name, color: '#c84b2c' }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      parse: (raw: string) => parse(raw),
      create: (draft: unknown) => create(draft),
      categories: async () => [],
      tags: () => tagsMock(),
      createTag: (name: string, _color: string) => createTagMock(name),
    },
  };
});

const TAGS: QuickAddResult = {
  title: '站会',
  date: '2026-11-20',
  time: '10:30',
  rrule: '',
  tags: [
    { kind: 'date', label: '11月20日', text: '明天' },
    { kind: 'time', label: '10:30', text: '10:30' },
  ],
};

/** QuickAdd's chips carry tooltips, and a tooltip needs its provider. */
function show(props: Partial<Parameters<typeof QuickAdd>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <QuickAdd {...props} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('QuickAdd', () => {
  beforeEach(() => {
    parse.mockReset();
    parse.mockResolvedValue({ title: '', date: '', time: '', rrule: '', tags: [] });
    create.mockReset();
    create.mockResolvedValue({});
  });

  it('shows a chip per fragment and deletes only that slice', async () => {
    parse.mockResolvedValue(TAGS);
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '明天 10:30 站会');

    await waitFor(() => expect(screen.getByText('11月20日')).toBeTruthy());
    expect(screen.getByText('10:30')).toBeTruthy();

    // Dropping the date leaves the time and the title alone.
    parse.mockResolvedValue({ ...TAGS, tags: [TAGS.tags![1]!] });
    await user.click(screen.getByLabelText('去掉 11月20日'));

    expect((field as HTMLInputElement).value).toBe('10:30 站会');
    expect(await screen.findByText('10:30')).toBeTruthy();
    expect(screen.queryByText('11月20日')).toBeNull();
  });

  it('suggests existing tags on # and offers creating a new tag', async () => {
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项') as HTMLInputElement;
    await user.type(field, '写总结 #工');

    const existing = await screen.findByRole('option', { name: '#工作' });
    await user.click(existing);
    expect(field.value).toBe('写总结 #工作 ');

    await user.type(field, '#新想法');
    expect(await screen.findByRole('option', { name: /创建标签 “新想法”/ })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: '标签联想' })).toBeNull();
    expect(field.value).toBe('写总结 #工作 #新想法');
  });

  it('shows a cross-day toast when created item is scheduled for tomorrow', async () => {
    const tomorrowKey = tomorrow(isoDate(new Date()));
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    create.mockResolvedValue({ id: 'x1', title: '开会', date_local: tomorrowKey });

    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '开会{Enter}');

    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith(`已添加到明天（${tomorrowKey}）`),
    );
    successSpy.mockRestore();
  });

  it('ignores a slow answer for text that has since changed', async () => {
    let first: (value: QuickAddResult) => void = () => {};
    parse.mockImplementationOnce(
      () =>
        new Promise<QuickAddResult>((resolve) => {
          first = resolve;
        }),
    );
    parse.mockResolvedValue({ ...TAGS, tags: [] });
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '明');
    await waitFor(() => expect(parse).toHaveBeenCalledWith('明'));
    await user.type(field, '天');

    // The first keystroke's answer arrives last; it must not put the earlier date chip back.
    first(TAGS);
    await waitFor(() => expect(screen.queryByText('11月20日')).toBeNull());
  });

  it('re-parses when the last words were never read', async () => {
    // The chips belong to the parsed date/time standup draft. The parse for what follows is
    // still in flight when Enter arrives, so the chips are older than the
    // text: sending them with parsed=true told the server to keep them and
    // the item was saved with the wrong title and date.
    parse.mockImplementation((raw: string) =>
      raw.includes('站会') && raw.trim() === '明天 10:30 站会'
        ? Promise.resolve(TAGS)
        : new Promise<QuickAddResult>(() => {}),
    );
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '明天 10:30 站会');
    await waitFor(() => expect(screen.getByText('11月20日')).toBeTruthy());

    await user.type(field, '，再确认一下{Enter}');

    await waitFor(() => expect(create).toHaveBeenCalled());
    const sent = create.mock.calls[0]![0] as { parsed: boolean; raw: string; title: string };
    expect(sent.parsed).toBe(false);
    expect(sent.raw).toBe('明天 10:30 站会，再确认一下');
    expect(sent.title).toBe('明天 10:30 站会，再确认一下');
  });

  it('does not send a stale reading after saving', async () => {
    // Saving clears the line; a parse answer that was still in flight used to
    // land afterwards and put its chips back on an empty box.
    let slow: (value: QuickAddResult) => void = () => {};
    parse.mockImplementation((raw: string) => {
      if (raw === '明天 10:30 站会x') {
        return new Promise<QuickAddResult>((resolve) => {
          slow = resolve;
        });
      }
      return Promise.resolve(TAGS);
    });
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '明天 10:30 站会');
    await waitFor(() => expect(screen.getByText('11月20日')).toBeTruthy());

    await user.type(field, 'x');
    await waitFor(() => expect(parse).toHaveBeenCalledWith('明天 10:30 站会x'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(create).toHaveBeenCalled());

    slow(TAGS);
    await waitFor(() => expect(screen.queryByText('11月20日')).toBeNull());
  });

  // Two Enter presses in the same frame both read the old `busy`, which is how
  // one line of text became two rows on the server.
  it('sends one write when Enter is pressed twice in a row', async () => {
    parse.mockResolvedValue(TAGS);
    let finish = () => {};
    create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '明天 10:30 站会');
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    finish();
    await waitFor(() => expect((field as HTMLInputElement).value).toBe(''));
  });

  it("submits with the parser's reading and clears the line", async () => {
    parse.mockResolvedValue(TAGS);
    const saved = vi.fn();
    const user = userEvent.setup();
    show({ onSaved: saved });

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '明天 10:30 站会{Enter}');

    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect((field as HTMLInputElement).value).toBe('');
  });

  it('shows an explicit submit button when text is entered and submits on click', async () => {
    parse.mockResolvedValue(TAGS);
    const saved = vi.fn();
    const user = userEvent.setup();
    show({ onSaved: saved });

    expect(screen.queryByRole('button', { name: '添加' })).toBeNull();
    const field = screen.getByLabelText('添加事项');
    await user.type(field, '买牛奶');
    const submitBtn = screen.getByRole('button', { name: '添加' });
    await user.click(submitBtn);

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect((field as HTMLInputElement).value).toBe('');
  });

  it('expands inline notes on Shift+Enter and sends description on submit', async () => {
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '写周报');
    await user.keyboard('{Shift>}{Enter}{/Shift}');

    const notes = await screen.findByLabelText('备注');
    await waitFor(() => expect(document.activeElement).toBe(notes));
    await user.type(notes, '补充本周进度{Enter}');

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '写周报',
        description: '补充本周进度',
      }),
    );
  });

  it('detects multi-line paste and splits into multiple tasks', async () => {
    const toastSpy = vi.spyOn(toast, 'success');
    const user = userEvent.setup();
    show();

    const field = screen.getByLabelText('添加事项');
    await user.click(field);
    await user.paste('买牛奶\n交水费\n\n取快递');

    expect(await screen.findByText('检测到 3 行内容')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '拆分为 3 条任务' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
    expect(create).toHaveBeenNthCalledWith(1, expect.objectContaining({ title: '买牛奶' }));
    expect(create).toHaveBeenNthCalledWith(2, expect.objectContaining({ title: '交水费' }));
    expect(create).toHaveBeenNthCalledWith(3, expect.objectContaining({ title: '取快递' }));
    expect(toastSpy).toHaveBeenCalledWith('已创建 3 条事项');
  });

  it('binds #tag to api.create tags field and suppresses duplicate cross-day toast when onSaved is provided', async () => {
    const toastSpy = vi.spyOn(toast, 'success');
    toastSpy.mockClear();
    const tomorrowKey = tomorrow(isoDate(new Date()));
    create.mockResolvedValue({ id: 'x1', title: '评审需求', date_local: tomorrowKey });
    const onSaved = vi.fn();
    const user = userEvent.setup();
    show({ onSaved });

    const field = screen.getByLabelText('添加事项');
    await user.type(field, '评审需求 #工作 ');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '评审需求',
        tags: ['t1'],
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(toastSpy).not.toHaveBeenCalled();
  });
});
