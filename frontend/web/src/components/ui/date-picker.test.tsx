import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isoDate } from '@/lib/schedule';
import { DatePicker } from './date-picker';

describe('DatePicker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens calendar, picks a day, and triggers onChange then closes', () => {
    const onChange = vi.fn();
    render(<DatePicker value="2026-12-15" onChange={onChange} ariaLabel="目标日期" />);

    fireEvent.click(screen.getByRole('button', { name: '目标日期' }));
    const grid = screen.getByRole('grid', { name: '2026年12月' });
    fireEvent.click(within(grid).getByRole('button', { name: '2026-12-20' }));

    expect(onChange).toHaveBeenCalledWith('2026-12-20');
    expect(screen.queryByRole('grid', { name: '2026年12月' })).toBeNull();
  });

  it('selects today via the default quick preset button', () => {
    const todayKey = isoDate(new Date());
    const onChange = vi.fn();
    render(<DatePicker value="2024-01-05" onChange={onChange} ariaLabel="日期" />);

    fireEvent.click(screen.getByRole('button', { name: '日期' }));
    fireEvent.click(screen.getByRole('button', { name: '今天' }));

    expect(onChange).toHaveBeenCalledWith(todayKey);
  });

  it('switches year and month quickly via the header picker', () => {
    const onChange = vi.fn();
    render(<DatePicker value="2026-12-15" onChange={onChange} ariaLabel="生日" />);

    fireEvent.click(screen.getByRole('button', { name: '生日' }));
    fireEvent.click(screen.getByRole('button', { name: '切换年份和月份' }));

    const yearGroup = screen.getByRole('group', { name: '选择年份' });
    fireEvent.click(within(yearGroup).getByRole('button', { name: '1995' }));

    const monthGroup = screen.getByRole('group', { name: '选择月份' });
    fireEvent.click(within(monthGroup).getByRole('button', { name: '6月' }));

    const grid = screen.getByRole('grid', { name: '1995年6月' });
    fireEvent.click(within(grid).getByRole('button', { name: '1995-06-18' }));

    expect(onChange).toHaveBeenCalledWith('1995-06-18');
  });

  it('disables dates after maxDate', () => {
    const onChange = vi.fn();
    render(
      <DatePicker
        value="2026-12-15"
        maxDate="2026-12-18"
        onChange={onChange}
        ariaLabel="打卡日期"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '打卡日期' }));
    const grid = screen.getByRole('grid', { name: '2026年12月' });
    const futureBtn = within(grid).getByRole('button', { name: '2026-12-19' });
    const allowedBtn = within(grid).getByRole('button', { name: '2026-12-18' });

    expect((futureBtn as HTMLButtonElement).disabled).toBe(true);
    expect((allowedBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(futureBtn);
    expect(onChange).not.toHaveBeenCalled();
  });
});
