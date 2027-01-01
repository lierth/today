import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Item, Priority } from '@today/shared';
import { useListKeyboardNav } from './useListKeyboardNav';

const ITEMS: Item[] = [
  {
    id: 'a',
    title: '写报告',
    status: 'open',
    all_day: true,
    date_local: '2026-12-31',
    pinned: false,
    sort_key: 1,
    created_at: '',
    updated_at: '',
  },
  {
    id: 'b',
    title: '回邮件',
    status: 'open',
    all_day: true,
    date_local: '2026-12-31',
    pinned: false,
    sort_key: 2,
    created_at: '',
    updated_at: '',
  },
];

function Harness({
  isDockedOpen = false,
  onOpen = vi.fn(),
  onCloseDetail = vi.fn(),
  onToggleDone = vi.fn(),
  onSetPriority = vi.fn(),
  onMoveTomorrow = vi.fn(),
  onDelete = vi.fn(),
}: {
  isDockedOpen?: boolean;
  onOpen?: (id: string) => void;
  onCloseDetail?: () => void;
  onToggleDone?: (item: Item, done: boolean) => void;
  onSetPriority?: (item: Item, priority: Priority) => void;
  onMoveTomorrow?: (item: Item) => void;
  onDelete?: (item: Item) => void;
}) {
  const { selectedId } = useListKeyboardNav({
    items: ITEMS,
    isDockedOpen,
    onOpen,
    onCloseDetail,
    onToggleDone,
    onSetPriority,
    onMoveTomorrow,
    onDelete,
  });

  return (
    <div>
      <input aria-label="输入框" />
      <div data-testid="selected">{selectedId ?? ''}</div>
      {ITEMS.map((it) => (
        <div key={it.id} data-item={it.id}>
          {it.title}
        </div>
      ))}
    </div>
  );
}

describe('useListKeyboardNav', () => {
  it('supports ArrowDown/Up, Space, 1-4, T, Delete, and Escape', () => {
    const onOpen = vi.fn();
    const onCloseDetail = vi.fn();
    const onToggleDone = vi.fn();
    const onSetPriority = vi.fn();
    const onMoveTomorrow = vi.fn();
    const onDelete = vi.fn();

    render(
      <Harness
        isDockedOpen
        onOpen={onOpen}
        onCloseDetail={onCloseDetail}
        onToggleDone={onToggleDone}
        onSetPriority={onSetPriority}
        onMoveTomorrow={onMoveTomorrow}
        onDelete={onDelete}
      />,
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByTestId('selected').textContent).toBe('a');
    expect(onOpen).toHaveBeenCalledWith('a');

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByTestId('selected').textContent).toBe('b');
    expect(onOpen).toHaveBeenCalledWith('b');

    fireEvent.keyDown(window, { key: ' ' });
    expect(onToggleDone).toHaveBeenCalledWith(ITEMS[1], true);

    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '4' });
    expect(onSetPriority).toHaveBeenNthCalledWith(1, ITEMS[1], 3);
    expect(onSetPriority).toHaveBeenNthCalledWith(2, ITEMS[1], 0);

    fireEvent.keyDown(window, { key: 't' });
    expect(onMoveTomorrow).toHaveBeenCalledWith(ITEMS[1]);

    fireEvent.keyDown(window, { key: 'Delete' });
    expect(onDelete).toHaveBeenCalledWith(ITEMS[1]);

    fireEvent.keyDown(window, { key: 'Backspace', metaKey: true });
    expect(onDelete).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('selected').textContent).toBe('');
    expect(onCloseDetail).toHaveBeenCalledTimes(1);
  });

  it('ignores shortcuts while focus is inside an input', () => {
    const onOpen = vi.fn();
    const onToggleDone = vi.fn();
    const onDelete = vi.fn();

    render(<Harness onOpen={onOpen} onToggleDone={onToggleDone} onDelete={onDelete} />);
    const input = screen.getByLabelText('输入框');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: ' ' });
    fireEvent.keyDown(input, { key: 'Delete' });

    expect(screen.getByTestId('selected').textContent).toBe('');
    expect(onOpen).not.toHaveBeenCalled();
    expect(onToggleDone).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
  });
});
