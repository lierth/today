import { useMemo, useRef } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useI18n } from '@/lib/i18n';
import { haptic } from '@/lib/haptics';
import { GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Hint } from './Hint';
import { ItemRow, type ItemRowProps } from './ItemRow';
import type { Item } from '@today/shared';

export function ItemList({
  items,
  render,
  onReorder,
}: {
  items: Item[];
  render: (item: Item) => ItemRowProps;
  onReorder: (ids: string[]) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const lastOverIdRef = useRef<string | null>(null);

  const onDragStart = (event: DragStartEvent) => {
    lastOverIdRef.current = String(event.active.id);
    haptic('medium');
  };

  const onDragOver = (event: DragOverEvent) => {
    const overId = event.over ? String(event.over.id) : null;
    if (overId && overId !== lastOverIdRef.current) {
      lastOverIdRef.current = overId;
      haptic('light');
    }
  };

  const onDragCancel = () => {
    lastOverIdRef.current = null;
  };

  const onDragEnd = (event: DragEndEvent) => {
    lastOverIdRef.current = null;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    haptic('light');
    onReorder(arrayMove(ids, from, to));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {items.map((item) => (
          <SortableRow key={item.id} {...render(item)} />
        ))}
      </SortableContext>
    </DndContext>
  );
}

function SortableRow(props: ItemRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.item.id,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'border-t border-[var(--line-2)] first:border-t-0',
        isDragging &&
          'relative z-10 scale-[1.015] rounded-[10px] bg-[var(--card)] shadow-[var(--shadow-popover)] ring-1 ring-[var(--accent-line)]',
      )}
    >
      <ItemRow
        {...props}
        dragHandle={
          <Hint label={useI18n().t('itemList.dragSort')}>
            <button
              type="button"
              data-drag-handle="1"
              aria-label={useI18n().t('itemList.dragSortItem', { title: props.item.title })}
              className={cn(
                '-mr-1 grid min-h-6 min-w-6 h-9 w-6 shrink-0 touch-none cursor-grab place-items-center rounded-md',
                'text-[var(--faint)] hover:text-[var(--fg)] active:cursor-grabbing',
                'opacity-70 group-hover:opacity-100 focus-visible:opacity-100',
                'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]',
              )}
              {...attributes}
              {...listeners}
            >
              <GripVertical className="size-3.5" />
            </button>
          </Hint>
        }
      />
    </div>
  );
}
