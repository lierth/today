import { useCallback, useEffect, useState } from 'react';
import type { Item, Priority } from '@today/shared';

export interface UseListKeyboardNavOptions {
  items: Item[];
  enabled?: boolean;
  /** When true (e.g. xl docked detail pane is open), ArrowUp/Down updates the right pane live. */
  isDockedOpen?: boolean;
  onOpen: (id: string) => void;
  onCloseDetail?: () => void;
  onToggleDone: (item: Item, done: boolean) => void;
  onSetPriority: (item: Item, priority: Priority) => void;
  onMoveTomorrow: (item: Item) => void;
  onDelete: (item: Item) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector(
      '[role="dialog"][data-state="open"], [data-slot="dialog-content"][data-state="open"], [data-slot="sheet-content"][data-state="open"]',
    ),
  );
}

const DIGIT_TO_PRIORITY: Record<string, Priority> = {
  '1': 3,
  '2': 2,
  '3': 1,
  '4': 0,
};

/**
 * Full desktop keyboard triage workflow for task lists (`TodayPage` / `InboxPage`).
 * Supports ArrowUp/Down, Enter, Space, 1-4 priority, T (tomorrow), Delete/Cmd+Backspace, Escape.
 */
export function useListKeyboardNav({
  items,
  enabled = true,
  isDockedOpen = false,
  onOpen,
  onCloseDetail,
  onToggleDone,
  onSetPriority,
  onMoveTomorrow,
  onDelete,
}: UseListKeyboardNavOptions) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const clearSelection = useCallback(() => setSelectedId(null), []);

  // Drop stale selection when the item disappears from the visible list.
  useEffect(() => {
    if (selectedId && !items.some((it) => it.id === selectedId)) {
      setSelectedId(null);
    }
  }, [items, selectedId]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      if (isEditableTarget(e.target) || hasOpenModal()) return;

      const key = e.key;

      if (key === 'Escape') {
        if (selectedId || isDockedOpen) {
          e.preventDefault();
          setSelectedId(null);
          onCloseDetail?.();
        }
        return;
      }

      if (items.length === 0) return;

      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        const curIdx = selectedId ? items.findIndex((it) => it.id === selectedId) : -1;
        const nextIdx =
          key === 'ArrowDown'
            ? curIdx < 0
              ? 0
              : Math.min(items.length - 1, curIdx + 1)
            : curIdx < 0
              ? items.length - 1
              : Math.max(0, curIdx - 1);
        const nextItem = items[nextIdx];
        if (!nextItem) return;
        setSelectedId(nextItem.id);
        const rowEl = document.querySelector<HTMLElement>(`[data-item="${nextItem.id}"]`);
        rowEl?.scrollIntoView?.({ block: 'nearest' });
        if (isDockedOpen) {
          onOpen(nextItem.id);
        }
        return;
      }

      if (!selectedId) return;
      const current = items.find((it) => it.id === selectedId);
      if (!current) return;

      if (key === 'Delete' || ((e.metaKey || e.ctrlKey) && key === 'Backspace')) {
        e.preventDefault();
        onDelete(current);
        return;
      }

      if (e.metaKey || e.ctrlKey) return;

      if (key === 'Enter') {
        e.preventDefault();
        onOpen(current.id);
        return;
      }

      if (key === ' ') {
        e.preventDefault();
        onToggleDone(current, current.status !== 'done');
        return;
      }

      const priority = DIGIT_TO_PRIORITY[key];
      if (priority !== undefined) {
        e.preventDefault();
        onSetPriority(current, priority);
        return;
      }

      if (key === 't' || key === 'T') {
        e.preventDefault();
        onMoveTomorrow(current);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    enabled,
    isDockedOpen,
    items,
    onCloseDetail,
    onDelete,
    onMoveTomorrow,
    onOpen,
    onSetPriority,
    onToggleDone,
    selectedId,
  ]);

  return { selectedId, setSelectedId, clearSelection };
}
