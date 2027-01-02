import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Item } from '@today/shared';
import { ItemRow } from './ItemRow';

const { hapticSpy, isMobileState } = vi.hoisted(() => ({
  hapticSpy: vi.fn(),
  isMobileState: { value: true },
}));

vi.mock('@/lib/haptics', () => ({
  haptic: (kind?: string) => hapticSpy(kind),
}));

vi.mock('@/lib/useIsMobile', () => ({
  useIsMobile: () => isMobileState.value,
}));

vi.mock('@/lib/queries', () => ({
  useCategories: () => ({ data: [] }),
}));

const SAMPLE_ITEM: Item = {
  id: 'it-1',
  title: '买牛奶',
  description: '',
  all_day: true,
  date_local: '2027-01-01',
  status: 'open',
  pinned: false,
  sort_key: 0,
  priority: 0,
  urgent: false,
  important: false,
  category_id: '',
  created_at: '2027-01-01T00:00:00Z',
  updated_at: '2027-01-01T00:00:00Z',
};

function renderRow(overrides: Partial<React.ComponentProps<typeof ItemRow>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    item: SAMPLE_ITEM,
    onToggle: vi.fn(),
    onOpen: vi.fn(),
    onPin: vi.fn(),
    onMoveTomorrow: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  const view = render(
    <QueryClientProvider client={client}>
      <ItemRow {...props} />
    </QueryClientProvider>,
  );
  return { ...view, props };
}

describe('ItemRow mobile swipe gestures', () => {
  afterEach(() => {
    hapticSpy.mockClear();
    isMobileState.value = true;
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  it('completes item and buzzes lightly on right swipe past 64px', () => {
    const { container, props } = renderRow();
    const row = container.querySelector('[data-item="it-1"]') as HTMLElement;

    fireEvent.touchStart(row, { touches: [{ clientX: 80, clientY: 120 }] });
    fireEvent.touchMove(row, { touches: [{ clientX: 160, clientY: 122 }] });
    expect(hapticSpy).toHaveBeenCalledWith('light');
    expect(row.style.transform).toContain('translate3d(80px, 0, 0)');

    fireEvent.touchEnd(row);
    expect(props.onToggle).toHaveBeenCalledWith(true);
  });

  it('reserves 0-32px left edge strictly for native edge-back navigation', () => {
    const { container, props } = renderRow();
    const row = container.querySelector('[data-item="it-1"]') as HTMLElement;

    fireEvent.touchStart(row, { touches: [{ clientX: 24, clientY: 120 }] });
    fireEvent.touchMove(row, { touches: [{ clientX: 120, clientY: 120 }] });
    fireEvent.touchEnd(row);

    expect(props.onToggle).not.toHaveBeenCalled();
    expect(hapticSpy).not.toHaveBeenCalled();
    expect(row.style.transform).toBe('');
  });

  it('snaps open left actions past -56px and closes on vertical page scroll > 6px', () => {
    const { container } = renderRow();
    const row = container.querySelector('[data-item="it-1"]') as HTMLElement;

    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    fireEvent.touchStart(row, { touches: [{ clientX: 220, clientY: 120 }] });
    fireEvent.touchMove(row, { touches: [{ clientX: 150, clientY: 120 }] });
    fireEvent.touchEnd(row);

    expect(row.style.transform).toBe('translate3d(-132px, 0, 0)');
    expect(screen.getByText('明天')).toBeTruthy();
    expect(screen.getByText('删除')).toBeTruthy();

    act(() => {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: 24 });
      window.dispatchEvent(new Event('scroll'));
    });
    expect(row.style.transform).toBe('');
  });

  it('shows skip-once left-swipe action for recurring items and triggers onToggleCancelled', () => {
    const onToggleCancelled = vi.fn();
    const { container } = renderRow({
      item: { ...SAMPLE_ITEM, id: 'rec-1', title: '每周复盘', rrule: 'FREQ=WEEKLY' },
      onMoveTomorrow: undefined,
      onToggleCancelled,
    });
    const row = container.querySelector('[data-item="rec-1"]') as HTMLElement;

    fireEvent.touchStart(row, { touches: [{ clientX: 220, clientY: 120 }] });
    fireEvent.touchMove(row, { touches: [{ clientX: 150, clientY: 120 }] });
    fireEvent.touchEnd(row);

    expect(row.style.transform).toBe('translate3d(-132px, 0, 0)');
    const skipBtn = container.querySelector('[data-swipe-action="skip-once"]') as HTMLButtonElement;
    expect(skipBtn).toBeTruthy();
    expect(skipBtn.textContent).toContain('跳过本次');

    fireEvent.click(skipBtn);
    expect(onToggleCancelled).toHaveBeenCalledTimes(1);
  });

  it('shows skip-occurrence wording for recurring items in desktop menu', async () => {
    isMobileState.value = false;
    const onToggleCancelled = vi.fn();
    renderRow({
      item: { ...SAMPLE_ITEM, id: 'rec-2', title: '晨跑', series_id: 'ser-1' },
      onMoveTomorrow: undefined,
      onToggleCancelled,
    });

    const moreBtn = screen.getByRole('button', { name: '更多操作：晨跑' });
    fireEvent.pointerDown(moreBtn, { button: 0, ctrlKey: false });
    fireEvent.click(moreBtn);

    const skipMenuItem = await screen.findByRole('menuitem', { name: '仅跳过本次' });
    expect(skipMenuItem).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '放弃' })).toBeNull();
    fireEvent.click(skipMenuItem);
    expect(onToggleCancelled).toHaveBeenCalledTimes(1);
  });
});
