import { describe, expect, it } from 'vitest';
import { addDays, getQuickDatePresets, nextWeek, tomorrow } from './schedule';

describe('schedule quick date helpers', () => {
  it('computes addDays, tomorrow, and nextWeek across month/year boundaries', () => {
    expect(tomorrow('2026-12-31')).toBe('2027-01-01');
    expect(nextWeek('2026-12-31')).toBe('2027-01-07');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('returns the four standard quick date presets', () => {
    expect(getQuickDatePresets('2026-12-31')).toEqual([
      { id: 'today', label: '今天', date: '2026-12-31' },
      { id: 'tomorrow', label: '明天', date: '2027-01-01' },
      { id: 'nextWeek', label: '下周', date: '2027-01-07' },
      { id: 'none', label: '无日期', date: '' },
    ]);
  });
});
