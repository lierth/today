import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Item } from '@today/shared';
import { ItemList } from './ItemList';

const hapticSpy = vi.fn();
let capturedHandlers: {
  onDragStart?: (e: { active: { id: string } }) => void;
  onDragOver?: (e: { active: { id: string }; over: { id: string } | null }) => void;
  onDragEnd?: (e: { active: { id: string }; over: { id: string } | null }) => void;
} = {};

vi.mock('@/lib/haptics', () => ({
  haptic: (kind?: string) => hapticSpy(kind),
}));

vi.mock('@/lib/queries', () => ({
  useCategories: () => ({ data: [] }),
}));

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...actual,
    DndContext: (props: {
      children: React.ReactNode;
      onDragStart?: (e: { active: { id: string } }) => void;
      onDragOver?: (e: { active: { id: string }; over: { id: string } | null }) => void;
      onDragEnd?: (e: { active: { id: string }; over: { id: string } | null }) => void;
    }) => {
      capturedHandlers = {
        onDragStart: props.onDragStart,
        onDragOver: props.onDragOver,
        onDragEnd: props.onDragEnd,
      };
      return <div>{props.children}</div>;
    },
  };
});

const ITEMS: Item[] = [
  {
    id: 'a',
    title: '第一项',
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
  },
  {
    id: 'b',
    title: '第二项',
    description: '',
    all_day: true,
    date_local: '2027-01-01',
    status: 'open',
    pinned: false,
    sort_key: 1,
    priority: 0,
    urgent: false,
    important: false,
    category_id: '',
    created_at: '2027-01-01T00:00:00Z',
    updated_at: '2027-01-01T00:00:00Z',
  },
];

describe('ItemList drag haptics', () => {
  afterEach(() => {
    hapticSpy.mockClear();
    capturedHandlers = {};
  });

  it('triggers medium haptic on drag start, light once per newly crossed row, and light on reorder end', () => {
    const onReorder = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ItemList
            items={ITEMS}
            onReorder={onReorder}
            render={(item) => ({
              item,
              onToggle: vi.fn(),
              onOpen: vi.fn(),
              onPin: vi.fn(),
              onDelete: vi.fn(),
            })}
          />
        </TooltipProvider>
      </QueryClientProvider>,
    );

    capturedHandlers.onDragStart?.({ active: { id: 'a' } });
    expect(hapticSpy).toHaveBeenLastCalledWith('medium');

    capturedHandlers.onDragOver?.({ active: { id: 'a' }, over: { id: 'a' } });
    expect(hapticSpy).toHaveBeenCalledTimes(1);

    capturedHandlers.onDragOver?.({ active: { id: 'a' }, over: { id: 'b' } });
    expect(hapticSpy).toHaveBeenCalledTimes(2);
    expect(hapticSpy).toHaveBeenLastCalledWith('light');

    capturedHandlers.onDragOver?.({ active: { id: 'a' }, over: { id: 'b' } });
    expect(hapticSpy).toHaveBeenCalledTimes(2);

    capturedHandlers.onDragEnd?.({ active: { id: 'a' }, over: { id: 'b' } });
    expect(hapticSpy).toHaveBeenCalledTimes(3);
    expect(hapticSpy).toHaveBeenLastCalledWith('light');
    expect(onReorder).toHaveBeenCalledWith(['b', 'a']);
  });
});
