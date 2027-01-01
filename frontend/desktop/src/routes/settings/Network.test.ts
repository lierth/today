import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import Network from './Network.svelte';
import type { SettingsView } from '../../mygo';

const { testConn, setMode, restartApp } = vi.hoisted(() => ({
  testConn: vi.fn(),
  setMode: vi.fn(),
  restartApp: vi.fn(),
}));

vi.mock('../../mygo', () => ({
  Panel: {
    testBackendConnection: testConn,
    setBackendMode: setMode,
    restartApp,
    setListenPort: vi.fn(),
    localNetworkHelp: vi.fn(),
  },
}));

const baseData = {
  settings: { proxy_mode: 'off' },
  listen_port: '18680',
  listen_note: '',
  local_net: 'ok',
  proxy_summary: '直连',
  dev: false,
  backend_mode: 'local',
  remote_url: '',
} as unknown as SettingsView;

describe('Network dual-mode backend', () => {
  beforeEach(() => {
    testConn.mockReset().mockResolvedValue({ ok: true, message: '连接成功（2.0.0）' });
    setMode.mockReset().mockResolvedValue({ ok: true, message: '已切换' });
  });

  it('switches to remote mode, tests connection, and saves', async () => {
    const reload = vi.fn();
    render(Network, { props: { data: baseData, save: vi.fn(), reload } });
    const user = userEvent.setup();

    await user.click(screen.getByRole('radio', { name: '远程后端' }));
    await user.type(screen.getByLabelText('远程后端地址'), 'https://today.example.com');
    await user.type(screen.getByLabelText('远程用户名'), 'alice');
    await user.type(screen.getByLabelText('远程访问密码'), 'secret123');
    await user.click(screen.getByRole('button', { name: '测试连接' }));
    expect(testConn).toHaveBeenCalledWith('https://today.example.com', 'alice', 'secret123');
    expect((await screen.findByRole('status')).textContent).toContain('连接成功');

    await user.click(screen.getByRole('button', { name: '保存并切换' }));
    expect(setMode).toHaveBeenCalledWith('remote', 'https://today.example.com', 'alice', 'secret123');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('shows one-click restart button when mode switch returns needs_restart', async () => {
    restartApp.mockReset().mockResolvedValue(undefined);
    setMode.mockResolvedValue({ ok: true, message: '请重启', needs_restart: true });
    render(Network, { props: { data: baseData, save: vi.fn(), reload: vi.fn() } });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '保存并切换' }));
    await user.click(await screen.findByRole('button', { name: '立即重启' }));
    expect(restartApp).toHaveBeenCalledOnce();
  });

  it('hides proxy card and displays account role identity when connected remotely', () => {
    const remoteAdmin = {
      ...baseData,
      backend_mode: 'remote',
      remote_connected: true,
      remote_url: 'https://today.example.com',
      remote_username: 'owner',
      remote_is_admin: true,
    } as unknown as SettingsView;
    const { unmount } = render(Network, {
      props: { data: remoteAdmin, save: vi.fn(), reload: vi.fn() },
    });
    expect(screen.queryByText('代理')).toBeNull();
    expect(screen.queryByText('本机服务')).toBeNull();
    expect(screen.getByText(/@owner · 管理员/)).toBeTruthy();
    unmount();

    const remoteMember = {
      ...remoteAdmin,
      remote_username: 'alice',
      remote_is_admin: false,
      remote_token_set: true,
    } as unknown as SettingsView;
    render(Network, { props: { data: remoteMember, save: vi.fn(), reload: vi.fn() } });
    expect(screen.queryByText('代理')).toBeNull();
    expect(screen.getByText(/@alice · 成员/)).toBeTruthy();
    expect(screen.getByLabelText('远程访问密码').getAttribute('placeholder')).toBe(
      '••••••••（已保存，留空不变）',
    );
  });
});
