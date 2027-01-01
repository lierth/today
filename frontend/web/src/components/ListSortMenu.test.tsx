import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Item } from '@today/shared';
import { ListSortMenu, sortItems, useListSort } from './ListSortMenu';

function makeItem(overrides: Partial<Item> & { id: string; title: string }): Item {
  return {
    all_day: true,
    date_local: '2026-12-31',
    status: 'open',
    pinned: false,
    sort_key: 0,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

describe('ListSortMenu & sortItems', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('sorts items by time, priority, category, and title while keeping manual order intact', () => {
    const a = makeItem({
      id: 'a',
      title: 'Beta',
      priority: 1,
      category_id: 'c2',
      all_day: false,
      starts_at: '2026-12-31T15:00:00+08:00',
    });
    const b = makeItem({
      id: 'b',
      title: 'Alpha',
      priority: 3,
      category_id: 'c1',
      all_day: false,
      starts_at: '2026-12-31T09:00:00+08:00',
    });
    const c = makeItem({
      id: 'c',
      title: 'Gamma',
      priority: 2,
      category_id: '',
      all_day: true,
    });
    const catMap = new Map([
      ['c1', '工作'],
      ['c2', '生活'],
    ]);

    expect(sortItems([a, b, c], 'manual', catMap).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(sortItems([a, b, c], 'time', catMap).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(sortItems([a, b, c], 'priority', catMap).map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(sortItems([a, b, c], 'category', catMap).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(sortItems([a, b, c], 'title', catMap).map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });

  it('persists selected sort mode to localStorage via useListSort', async () => {
    function Harness() {
      const [mode, setMode] = useListSort('test:sort');
      return <ListSortMenu value={mode} onChange={setMode} />;
    }

    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: '排序：手动排序' }));
    await user.click(screen.getByRole('menuitem', { name: '按优先级' }));

    expect(window.localStorage.getItem('test:sort')).toBe('priority');
    expect(screen.getByRole('button', { name: '排序：按优先级' })).toBeTruthy();
  });
});
