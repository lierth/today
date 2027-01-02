import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Flame } from 'lucide-react';
import { Collapsible } from './collapsible';
import { EmptyState } from './empty-state';
import { InlineAlert } from './inline-alert';
import { InlineQuickForm } from './inline-quick-form';
import { PageHeader } from './page-header';
import { SegmentedTabs } from '../SegmentedTabs';

describe('extracted UI primitives', () => {
  it('renders EmptyState with semantic tone badge, description, and action', () => {
    render(
      <EmptyState
        tone="q1"
        icon={<Flame className="size-5" data-testid="empty-icon" />}
        title="还没有习惯项目"
        description="按次或按时长记录每日坚持"
        action={<button type="button">创建第一个习惯</button>}
        compact
      />,
    );

    expect(screen.getByText('还没有习惯项目')).toBeTruthy();
    expect(screen.getByText('按次或按时长记录每日坚持')).toBeTruthy();
    expect(screen.getByRole('button', { name: '创建第一个习惯' })).toBeTruthy();

    const badge = screen.getByTestId('empty-icon').parentElement;
    expect(badge?.className).toContain('rounded-[14px]');
    expect(badge?.className).toContain('icon-well-emblem');
    expect(badge?.className).toContain('border');
    expect(badge?.className).toContain('bg-[var(--q1-soft)]');
    expect(badge?.className).toContain('text-[var(--q1)]');
  });

  it('renders PageHeader with semantic h1, icon, actions, and bordered toggle', () => {
    const { rerender } = render(
      <PageHeader title="收集箱" icon={<Flame className="size-5" />} actions={<span>0 条</span>} />,
    );

    const heading = screen.getByRole('heading', { level: 1, name: '收集箱' });
    const header = heading.closest('header');
    expect(header?.className).toContain('md:border-b');
    expect(screen.getByText('0 条')).toBeTruthy();

    rerender(<PageHeader title="即将到来" bordered={false} />);
    const bareHeader = screen.getByRole('heading', { level: 1, name: '即将到来' }).closest('header');
    expect(bareHeader?.className).toContain('hidden md:flex');
    expect(bareHeader?.className).not.toContain('md:border-b');
  });

  it('renders InlineAlert with role="alert" for both banner and inline variants', () => {
    const { rerender } = render(<InlineAlert>加载失败</InlineAlert>);
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toContain('加载失败');
    expect(banner.className).toContain('bg-[var(--error-soft)]');
    expect(banner.className).toContain('text-[13px]');

    rerender(<InlineAlert variant="inline">表单校验失败</InlineAlert>);
    const inline = screen.getByRole('alert');
    expect(inline.textContent).toContain('表单校验失败');
    expect(inline.className).toContain('text-[12px]');
    expect(inline.className).not.toContain('bg-[var(--error-soft)]');
  });

  it('renders Collapsible with synchronized data-open, aria-hidden, and inert', () => {
    const { container, rerender } = render(
      <Collapsible open={false}>
        <span>隐藏内容</span>
      </Collapsible>,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('data-open')).toBe('false');
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(root.hasAttribute('inert')).toBe(true);

    rerender(
      <Collapsible open>
        <span>展开内容</span>
      </Collapsible>,
    );
    expect(root.getAttribute('data-open')).toBe('true');
    expect(root.getAttribute('aria-hidden')).toBeNull();
    expect(root.hasAttribute('inert')).toBe(false);
  });

  it('renders InlineQuickForm and submits trimmed values when enabled', () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const { rerender } = render(
      <InlineQuickForm
        value=""
        onChange={onChange}
        onSubmit={onSubmit}
        placeholder="记下来"
        submitLabel="添加"
      />,
    );
    const btn = screen.getByRole('button', { name: '添加' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);

    rerender(
      <InlineQuickForm
        value="新想法"
        onChange={onChange}
        onSubmit={onSubmit}
        placeholder="记下来"
        submitLabel="添加"
      />,
    );
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('supports roving tabIndex and arrow/Home/End keyboard navigation in SegmentedTabs', () => {
    const onChange = vi.fn();
    render(
      <SegmentedTabs
        ariaLabel="视图"
        value="a"
        onChange={onChange}
        options={[
          { value: 'a', label: '甲' },
          { value: 'b', label: '乙' },
          { value: 'c', label: '丙' },
        ]}
      />,
    );
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]!.getAttribute('tabindex')).toBe('0');
    expect(tabs[1]!.getAttribute('tabindex')).toBe('-1');

    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('b');
    expect(document.activeElement).toBe(tabs[1]);

    fireEvent.keyDown(tabs[0]!, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('c');
    expect(document.activeElement).toBe(tabs[2]);

    fireEvent.keyDown(tabs[0]!, { key: 'Home' });
    expect(document.activeElement).toBe(tabs[0]);
  });
});
