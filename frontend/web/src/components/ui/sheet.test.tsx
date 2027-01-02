import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './sheet';

describe('Sheet bottom depth effect', () => {
  afterEach(() => {
    delete document.documentElement.dataset['sheetDepth'];
  });

  it('sets html[data-sheet-depth="open"] only while a bottom sheet is actually open', () => {
    const view = (open: boolean) => (
      <Sheet open={open}>
        <SheetContent side="bottom">
          <SheetTitle>测试面板</SheetTitle>
          <SheetDescription className="sr-only">测试</SheetDescription>
        </SheetContent>
      </Sheet>
    );

    const { rerender, unmount } = render(view(false));
    expect(document.documentElement.dataset['sheetDepth']).toBeUndefined();

    rerender(view(true));
    expect(document.documentElement.dataset['sheetDepth']).toBe('open');

    rerender(view(false));
    expect(document.documentElement.dataset['sheetDepth']).toBeUndefined();

    unmount();
  });

  it('keeps data-sheet-depth open, isolates parent drag, and lets touch events bubble to document', () => {
    const docTouchStart = vi.fn();
    const docTouchMove = vi.fn();
    document.addEventListener('touchstart', docTouchStart);
    document.addEventListener('touchmove', docTouchMove);

    const view = (childOpen: boolean) => (
      <Sheet open>
        <SheetContent side="bottom" data-testid="parent-sheet">
          <SheetTitle>父面板</SheetTitle>
          <SheetDescription className="sr-only">父面板</SheetDescription>
          <Sheet open={childOpen}>
            <SheetContent side="bottom" data-testid="child-sheet">
              <SheetTitle>子面板</SheetTitle>
              <SheetDescription className="sr-only">子面板</SheetDescription>
              <button type="button">图标项</button>
            </SheetContent>
          </Sheet>
        </SheetContent>
      </Sheet>
    );

    const { rerender, unmount } = render(view(true));
    try {
      expect(document.documentElement.dataset['sheetDepth']).toBe('open');

      const parentSheet = screen.getByTestId('parent-sheet');
      const childBtn = screen.getByRole('button', { name: '图标项' });

      // (a) Child sheet drag must not trigger drag state or transform on parent sheet.
      fireEvent.touchStart(childBtn, {
        touches: [{ clientX: 20, clientY: 20 }],
        changedTouches: [{ clientX: 20, clientY: 20 }],
      });
      fireEvent.touchMove(childBtn, {
        touches: [{ clientX: 20, clientY: 140 }],
        changedTouches: [{ clientX: 20, clientY: 140 }],
      });
      expect(parentSheet.getAttribute('data-dragging')).toBeNull();
      expect(parentSheet.style.transform).toBe('');
      expect(screen.getByTestId('child-sheet').getAttribute('data-dragging')).toBe('true');

      // (b) Native touchstart/touchmove on both child and parent sheets still bubble to document.
      expect(docTouchStart).toHaveBeenCalledTimes(1);
      expect(docTouchMove).toHaveBeenCalledTimes(1);

      fireEvent.touchStart(parentSheet, {
        touches: [{ clientX: 20, clientY: 20 }],
        changedTouches: [{ clientX: 20, clientY: 20 }],
      });
      fireEvent.touchMove(parentSheet, {
        touches: [{ clientX: 20, clientY: 140 }],
        changedTouches: [{ clientX: 20, clientY: 140 }],
      });
      expect(docTouchStart).toHaveBeenCalledTimes(2);
      expect(docTouchMove).toHaveBeenCalledTimes(2);

      rerender(view(false));
      expect(document.documentElement.dataset['sheetDepth']).toBe('open');

      unmount();
      expect(document.documentElement.dataset['sheetDepth']).toBeUndefined();
    } finally {
      document.removeEventListener('touchstart', docTouchStart);
      document.removeEventListener('touchmove', docTouchMove);
    }
  });
});

describe('Dialog mobile bottom-sheet mode', () => {
  const origMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: origMatchMedia });
    delete document.documentElement.dataset['sheetDepth'];
  });

  function mockMobile(matches: boolean) {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes('max-width') ? matches : false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  it('renders as bottom sheet with sheet-depth lifecycle by default on mobile', () => {
    mockMobile(true);
    const view = (open: boolean) => (
      <Dialog open={open}>
        <DialogContent>
          <DialogTitle>编辑</DialogTitle>
          <DialogDescription>描述</DialogDescription>
        </DialogContent>
      </Dialog>
    );

    const { rerender, unmount } = render(view(false));
    expect(document.documentElement.dataset['sheetDepth']).toBeUndefined();

    rerender(view(true));
    const content = screen.getByRole('dialog');
    expect(content.getAttribute('data-mobile-sheet')).toBe('true');
    expect(document.documentElement.dataset['sheetDepth']).toBe('open');

    rerender(view(false));
    expect(document.documentElement.dataset['sheetDepth']).toBeUndefined();

    unmount();
  });

  it('keeps centered modal without sheet-depth when mobileMode="center"', () => {
    mockMobile(true);
    render(
      <Dialog open>
        <DialogContent mobileMode="center">
          <DialogTitle>选择器</DialogTitle>
          <DialogDescription className="sr-only">选择日期</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const content = screen.getByRole('dialog');
    expect(content.getAttribute('data-mobile-sheet')).toBeNull();
    expect(document.documentElement.dataset['sheetDepth']).toBeUndefined();
  });
});
