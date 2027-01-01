import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import Devices from './Devices.svelte';
import type { SettingsView } from '../../mygo';

const { discover, pair, openPage } = vi.hoisted(() => ({
  discover: vi.fn(),
  pair: vi.fn(),
  openPage: vi.fn(),
}));
vi.mock('../../mygo', () => ({
  Panel: {
    discoverBoards: discover,
    pairBoard: pair,
    openPage,
  },
}));

const data = {
  devices: [
    {
      id: 'desk',
      name: '书桌屏',
      online: true,
      since: '在线',
      battery: '76%',
      climate: '',
      firmware: '0.2.0',
      city: '',
    },
  ],
} as SettingsView;

describe('device pairing', () => {
  beforeEach(() => {
    discover.mockReset().mockResolvedValue([]);
    pair.mockReset();
    openPage.mockReset().mockResolvedValue(undefined);
  });

  it('searches only on manual refresh while device status keeps updating', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const view = render(Devices, { props: { data, reload } });
    try {
      await act(async () => {
        await Promise.resolve();
      });
      expect(discover).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60000);
      });
      expect(discover).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(20);
      await fireEvent.click(screen.getByRole('button', { name: '刷新' }));
      expect(discover).toHaveBeenCalledOnce();
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('pairs the discovered hardware identity without asking for an ID or server', async () => {
    discover.mockResolvedValue([
      { id: 'today-aabbccddeeff', name: '显示屏 · ddeeff', pairable: true },
    ]);
    pair.mockResolvedValue({ id: 'today-aabbccddeeff', name: '书房' });
    const reload = vi.fn();
    render(Devices, { props: { data: { devices: [] } as unknown as SettingsView, reload } });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '刷新' }));
    await user.click(await screen.findByRole('button', { name: '连接' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '屏幕配对码' }));
    expect(screen.queryByRole('textbox', { name: 'ID' })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: '屏幕配对码' }), '123 456');
    await user.type(screen.getByRole('textbox', { name: '名称' }), '书房');
    await user.click(screen.getByRole('button', { name: '配对' }));
    expect(pair).toHaveBeenCalledWith('today-aabbccddeeff', '123456', '书房');
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.queryByRole('textbox', { name: '屏幕配对码' })).toBeNull();
  });

  it('keeps the code and name available when the board refuses pairing', async () => {
    discover.mockResolvedValue([
      { id: 'today-aabbccddeeff', name: '显示屏 · ddeeff', pairable: true },
    ]);
    pair.mockRejectedValue(new Error('配对码不正确或已过期'));
    const reload = vi.fn();
    render(Devices, { props: { data: { devices: [] } as unknown as SettingsView, reload } });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '刷新' }));
    await user.click(await screen.findByRole('button', { name: '连接' }));
    await user.type(screen.getByRole('textbox', { name: '屏幕配对码' }), '123456');
    await user.click(screen.getByRole('button', { name: '配对' }));
    expect((await screen.findByRole('alert')).textContent).toContain('配对码不正确或已过期');
    expect((screen.getByRole('textbox', { name: '屏幕配对码' }) as HTMLInputElement).value).toBe(
      '123456',
    );
    expect((screen.getByRole('button', { name: '配对' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it('hides LAN discovery in remote mode and opens workbench devices page', async () => {
    const remoteData = {
      ...data,
      backend_mode: 'remote',
      remote_url: 'https://today.example.com',
    } as SettingsView;
    render(Devices, { props: { data: remoteData, reload: vi.fn() } });
    expect(discover).not.toHaveBeenCalled();
    expect(screen.queryByText('附近的显示屏')).toBeNull();
    expect(screen.queryByRole('button', { name: '刷新' })).toBeNull();

    await userEvent.setup().click(screen.getByRole('button', { name: '打开工作台设备页' }));
    expect(openPage).toHaveBeenCalledWith('/settings#devices');
  });

  it('shows LAN discovery card and boundary note in local mode', async () => {
    render(Devices, {
      props: { data: { ...data, devices: [], backend_mode: 'local' } as SettingsView, reload: vi.fn() },
    });
    expect(screen.getByText('附近的显示屏')).toBeTruthy();
    expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy();
    expect(screen.getByText(/6 位码/)).toBeTruthy();
  });
});
