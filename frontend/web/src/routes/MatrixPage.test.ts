import { describe, expect, it } from 'vitest';
import type { Item } from '@today/shared';
import { groupMatrixByTime } from './MatrixPage';

function makeItem(id: string, dateLocal: string, inbox = false): Item {
  return {
    id,
    title: id,
    all_day: true,
    date_local: dateLocal,
    inbox,
    status: 'open',
    pinned: false,
    sort_key: 0,
    created_at: '2026-12-30T00:00:00Z',
    updated_at: '2026-12-30T00:00:00Z',
  };
}

describe('groupMatrixByTime', () => {
  it('buckets items into overdue, today, tomorrow, scheduled, and unscheduled in order', () => {
    const groups = groupMatrixByTime(
      [
        makeItem('no-date', '', true),
        makeItem('later', '2027-01-05'),
        makeItem('tmr', '2027-01-01'),
        makeItem('now', '2026-12-31'),
        makeItem('past', '2026-12-29'),
      ],
      '2026-12-31',
    );

    expect(groups.map((g) => g.label)).toEqual(['已逾期', '今天', '明天', '计划中', '无日期']);
    expect(groups[0]?.items[0]?.id).toBe('past');
    expect(groups[1]?.items[0]?.id).toBe('now');
    expect(groups[2]?.items[0]?.id).toBe('tmr');
    expect(groups[3]?.items[0]?.id).toBe('later');
    expect(groups[4]?.items[0]?.id).toBe('no-date');
  });
});
