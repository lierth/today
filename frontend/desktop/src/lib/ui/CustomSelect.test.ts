import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import CustomSelect from './CustomSelect.svelte';

const ZONES = [
  'Africa/Cairo',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/New_York',
  'Asia/Bangkok',
  'Asia/Dubai',
  'Asia/Hong_Kong',
  'Asia/Seoul',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Europe/Berlin',
  'Europe/London',
  'Europe/Paris',
  'UTC',
].map((z) => ({ value: z, label: z }));

describe('CustomSelect', () => {
  it('hides filter box for short lists and selects an option on click', async () => {
    const onchange = vi.fn();
    render(CustomSelect, {
      props: {
        ariaLabel: '菜单栏显示',
        value: 'icon',
        options: [
          { value: 'icon', label: '仅图标' },
          { value: 'progress', label: '进度' },
          { value: 'next', label: '下一项' },
        ],
        onchange,
      },
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: '菜单栏显示' }));
    expect(screen.queryByPlaceholderText('筛选')).toBeNull();
    await user.click(screen.getByRole('option', { name: '进度' }));
    expect(onchange).toHaveBeenCalledWith('progress');
  });

  it('shows filter box for long lists, filters options, and confirms with Enter', async () => {
    const onchange = vi.fn();
    render(CustomSelect, {
      props: {
        ariaLabel: '时区',
        value: 'Asia/Shanghai',
        options: ZONES,
        onchange,
      },
    });
    const user = userEvent.setup();
    const trigger = screen.getByRole('combobox', { name: '时区' });
    await user.click(trigger);

    const search = await screen.findByPlaceholderText('筛选');
    await waitFor(() => expect(document.activeElement).toBe(search));
    await user.type(search, 'tokyo');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Asia/Tokyo' })).toBeTruthy();

    await user.keyboard('{Enter}');
    expect(onchange).toHaveBeenCalledWith('Asia/Tokyo');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Escape and restores focus to trigger', async () => {
    render(CustomSelect, {
      props: {
        ariaLabel: '时区',
        value: 'Asia/Shanghai',
        options: ZONES,
      },
    });
    const user = userEvent.setup();
    const trigger = screen.getByRole('combobox', { name: '时区' });
    await user.click(trigger);
    expect(await screen.findByPlaceholderText('筛选')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
