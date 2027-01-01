import { createContext, useContext } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Provides the currently opened item ID without requiring Router context in leaf rows/tests. */
export const ActiveItemIdContext = createContext<string | null>(null);

export function useActiveItemId(): string | null {
  return useContext(ActiveItemIdContext);
}

// Keep the current list and its filters behind the dialog, including Mac deep links.
export function useItemDialog() {
  const [params, setParams] = useSearchParams();
  const itemId = params.get('item');
  function show(id?: string, add = false) {
    const next = new URLSearchParams(params);
    next.delete('item');
    if (next.get('focus') === 'add') next.delete('focus');
    if (id) next.set('item', id);
    else if (add) next.set('focus', 'add');
    setParams(next, { replace: true });
  }
  return {
    itemId,
    adding: !itemId && params.get('focus') === 'add',
    openItem: (id: string) => show(id),
    setAdding: (open: boolean) => show(undefined, open),
    closeItem: (nextId?: string) => show(nextId),
  };
}
