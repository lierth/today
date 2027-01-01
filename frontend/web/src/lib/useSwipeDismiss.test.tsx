import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@today/shared';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ConfirmProvider, useConfirm } from '@/components/Confirm';
import { ItemRow } from '@/components/ItemRow';

const originalMatchMedia = window.matchMedia;

function mockMobile(isMobile: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('max-width') ? isMobile : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
}

function touch(clientX: number, clientY: number) {
  const pt = { clientX, clientY };
  return { touches: [pt], changedTouches: [pt] };
}

const ITEM: Item = {
  id: 'swipe-1',
  title: '买咖啡豆',
  date_local: '2026-12-30',
  all_day: true,
  status: 'open',
  pinned: false,
  sort_key: 1,
  created_at: '2026-12-30T08:00:00Z',
  updated_at: '2026-12-30T08:00:00Z',
};

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

describe('mobile native sheets & gestures', () => {
  it('bottom sheet renders grabber and dismisses on downward pull past threshold', () => {
    const onOpenChange = vi.fn();
    render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent side="bottom" showCloseButton={false}>
          <SheetTitle>测试抽屉</SheetTitle>
          <div>内容</div>
        </SheetContent>
      </Sheet>,
    );

    const grabber = document.querySelector('[data-sheet-grabber]') as HTMLElement;
    expect(grabber).toBeTruthy();

    fireEvent.touchStart(grabber, touch(100, 100));
    fireEvent.touchMove(grabber, touch(100, 210));
    fireEvent.touchEnd(grabber);

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('bottom sheet snaps back when pulled less than threshold', () => {
    const onOpenChange = vi.fn();
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent side="bottom" showCloseButton={false}>
          <SheetTitle>回弹抽屉</SheetTitle>
          <div>内容</div>
        </SheetContent>
      </Sheet>,
    );

    const grabber = document.querySelector('[data-sheet-grabber]') as HTMLElement;
    fireEvent.touchStart(grabber, touch(100, 100));
    now = 1400;
    fireEvent.touchMove(grabber, touch(100, 130));
    fireEvent.touchEnd(grabber);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('confirm renders native mobile Action Sheet when viewport is mobile', async () => {
    mockMobile(true);
    let result: boolean | undefined;
    function Trigger() {
      const confirm = useConfirm();
      return (
        <button
          type="button"
          onClick={() => {
            void confirm('删除项目？', '删除后可在回收站恢复。', true).then((v) => {
              result = v;
            });
          }}
        >
          触发确认
        </button>
      );
    }

    render(
      <ConfirmProvider>
        <Trigger />
      </ConfirmProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '触发确认' }));
    const sheet = await screen.findByRole('dialog');
    expect(sheet.getAttribute('data-action-sheet')).toBe('confirm');
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(result).toBe(true));
  });

  it('ItemRow left swipe reveals actions and right swipe toggles done', () => {
    mockMobile(true);
    const onToggle = vi.fn();
    const onMoveTomorrow = vi.fn();
    const onDelete = vi.fn();

    render(
      <QueryClientProvider client={new QueryClient()}>
        <ItemRow
          item={ITEM}
          onToggle={onToggle}
          onOpen={vi.fn()}
          onPin={vi.fn()}
          onMoveTomorrow={onMoveTomorrow}
          onDelete={onDelete}
        />
      </QueryClientProvider>,
    );

    const row = document.querySelector(`[data-item="${ITEM.id}"]`) as HTMLElement;

    // Left swipe opens tomorrow / delete actions
    fireEvent.touchStart(row, touch(260, 40));
    fireEvent.touchMove(row, touch(120, 42));
    fireEvent.touchEnd(row);

    const tomorrowBtn = document.querySelector('[data-swipe-action="tomorrow"]') as HTMLElement;
    const deleteBtn = document.querySelector('[data-swipe-action="delete"]') as HTMLElement;
    expect(tomorrowBtn).toBeTruthy();
    expect(deleteBtn).toBeTruthy();

    fireEvent.click(tomorrowBtn);
    expect(onMoveTomorrow).toHaveBeenCalledOnce();

    // Right swipe past 64px toggles completion
    fireEvent.touchStart(row, touch(40, 40));
    fireEvent.touchMove(row, touch(130, 42));
    fireEvent.touchEnd(row);
    expect(onToggle).toHaveBeenCalledWith(true);
  });
});
