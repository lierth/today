import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DateTimePicker } from './date-time-picker';

describe('DateTimePicker', () => {
  it('opens calendar and time columns, picks date and time, and emits local ISO string on confirm', () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        value="2026-12-15T09:30"
        onChange={onChange}
        ariaLabel="提醒时间"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '提醒时间' }));
    const grid = screen.getByRole('grid', { name: '2026年12月' });
    fireEvent.click(within(grid).getByRole('button', { name: '2026-12-20' }));

    const hourList = screen.getByRole('listbox', { name: '小时' });
    fireEvent.click(within(hourList).getByRole('option', { name: '14' }));

    const minuteList = screen.getByRole('listbox', { name: '分钟' });
    fireEvent.click(within(minuteList).getByRole('option', { name: '45' }));

    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    expect(onChange).toHaveBeenCalledWith('2026-12-20T14:45');
  });

  it('clears the selected value via the clear button', () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        value="2026-12-15T09:30"
        onChange={onChange}
        ariaLabel="提醒时间"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '提醒时间' }));
    fireEvent.click(screen.getByRole('button', { name: '清除' }));
    expect(onChange).toHaveBeenCalledWith('');
  });
});
