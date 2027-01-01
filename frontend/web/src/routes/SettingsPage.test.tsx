import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmProvider } from '@/components/Confirm';
import {
  MobileChromeProvider,
  useMobileChrome,
  type MobileSubpageChrome,
} from '@/lib/mobileChrome';
import SettingsPage from './SettingsPage';

const mocks = vi.hoisted(() => ({
  settings: vi.fn(),
  updateSettings: vi.fn(),
  devices: vi.fn(),
  pairDevice: vi.fn(),
  backups: vi.fn(),
  updateStatus: vi.fn(),
  account: vi.fn(),
  updateAccount: vi.fn(),
  logout: vi.fn(),
  pushConfig: vi.fn(),
  pushSubscriptions: vi.fn(),
  adminUsers: vi.fn(),
  adminInvites: vi.fn(),
  adminCreateInvite: vi.fn(),
  adminRevokeInvite: vi.fn(),
  adminUpdateUser: vi.fn(),
  adminDeleteUser: vi.fn(),
  adminLogs: vi.fn(),
  setMode: vi.fn(),
  toggleTheme: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      settings: mocks.settings,
      updateSettings: mocks.updateSettings,
      devices: mocks.devices,
      pairDevice: mocks.pairDevice,
      backups: mocks.backups,
      updateStatus: mocks.updateStatus,
      account: mocks.account,
      updateAccount: mocks.updateAccount,
      logout: mocks.logout,
      pushConfig: mocks.pushConfig,
      pushSubscriptions: mocks.pushSubscriptions,
      adminUsers: mocks.adminUsers,
      adminInvites: mocks.adminInvites,
      adminCreateInvite: mocks.adminCreateInvite,
      adminRevokeInvite: mocks.adminRevokeInvite,
      adminUpdateUser: mocks.adminUpdateUser,
      adminDeleteUser: mocks.adminDeleteUser,
      adminLogs: mocks.adminLogs,
    },
  };
});

vi.mock('@/lib/theme', () => ({
  useTheme: () => ({
    mode: 'system',
    style: 'slate',
    isDark: false,
    setMode: mocks.setMode,
    toggleTheme: mocks.toggleTheme,
    theme: 'system',
    save: mocks.setMode,
  }),
  useUIStyle: () => ({
    style: 'slate',
    mode: 'system',
    isDark: false,
    setMode: mocks.setMode,
    toggleTheme: mocks.toggleTheme,
  }),
}));

function renderPage(hash = '') {
  window.location.hash = hash;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ConfirmProvider>
            <SettingsPage />
          </ConfirmProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.location.hash = '';
  mocks.settings.mockResolvedValue({
    settings: {
      weather_city: '邯郸市成安县',
      amap_weather_key: 'amap****1234',
      weather_api_key: 'wapi****5678',
      weather_amap_enabled: 'false',
      weather_api_enabled: 'true',
      weather_ip_fallback: 'true',
      night_off: 'true',
      night_start: '22:30',
      night_end: '06:30',
      sound_volume: '45',
      sound_keys: 'false',
      sound_alarm: 'true',
      alarm_lead_minutes: '15',
    },
    zones: ['Asia/Shanghai', 'UTC'],
    proxy_summary: '',
    weather: {
      key_set: true,
      masked: '',
      detail: '',
      city: '邯郸',
      fetched: '',
      source: '',
      disabled: false,
    },
    data_note: '',
  });
  mocks.updateSettings.mockResolvedValue({ settings: {} });
  mocks.devices.mockResolvedValue({ devices: [] });
  mocks.backups.mockResolvedValue({ backups: [], last_local: '' });
  mocks.adminLogs.mockResolvedValue({
    dir: '/data/logs',
    keep_days: 7,
    max_total_mb: 50,
    total_bytes: 2048,
    files: [{ name: 'today.log', size: 2048, mod_time: '2026-12-31T10:00:00Z' }],
    lines: [],
  });
  mocks.updateStatus.mockResolvedValue({
    version: '1.0.0',
    latest: '1.0.0',
    has_update: false,
    url: '',
    checked_at: '',
    status: '已是最新版本',
    deploy_mode: 'docker',
  });
  mocks.account.mockResolvedValue({
    user_id: 'owner',
    username: 'admin',
    display_name: '管理员',
    role: 'admin',
    is_admin: true,
    theme: 'system',
    has_password: true,
  });
  mocks.pushConfig.mockResolvedValue({ supported: false, public_key: '' });
  mocks.pushSubscriptions.mockResolvedValue([]);
  mocks.adminUsers.mockResolvedValue({
    users: [
      {
        id: 'owner',
        username: 'admin',
        display_name: '管理员',
        role: 'admin',
        disabled: false,
        created_at: '2026-12-31T00:00:00Z',
      },
      {
        id: 'u-alice',
        username: 'alice',
        display_name: 'Alice',
        role: 'member',
        disabled: false,
        created_at: '2026-12-31T01:00:00Z',
      },
    ],
  });
  mocks.adminInvites.mockResolvedValue({
    invites: [
      {
        id: 'inv-1',
        code: 'ABCD1234',
        note: '给朋友',
        created_by: 'owner',
        max_uses: 1,
        used_count: 0,
        created_at: '2026-12-31T01:00:00Z',
        active: true,
        register_url: 'http://localhost:18680/register?code=ABCD1234',
      },
    ],
  });
  mocks.adminCreateInvite.mockResolvedValue({
    invite: {
      id: 'inv-2',
      code: 'EFGH5678',
      note: '测试成员',
      created_by: 'owner',
      max_uses: 1,
      used_count: 0,
      created_at: '2026-12-31T02:00:00Z',
      active: true,
      register_url: 'http://localhost:18680/register?code=EFGH5678',
    },
  });
  mocks.adminRevokeInvite.mockResolvedValue({ ok: true });
  mocks.adminUpdateUser.mockResolvedValue({
    user: {
      id: 'u-alice',
      username: 'alice',
      display_name: 'Alice',
      role: 'member',
      disabled: true,
      created_at: '2026-12-31T01:00:00Z',
    },
    password: 'temp-pass-1234',
  });
  mocks.adminDeleteUser.mockResolvedValue({ ok: true });
});

describe('SettingsPage tabs, hash navigation, and key alignment', () => {
  it('switches to weather tab via #weather hash and renders synced weather values', async () => {
    renderPage('#weather');
    const cityInput = (await screen.findByLabelText('天气城市')) as HTMLInputElement;
    await waitFor(() => expect(cityInput.value).toBe('邯郸市成安县'));

    expect(screen.getByText('已配置 · amap****1234')).toBeTruthy();
    expect(screen.getByText('已配置 · wapi****5678')).toBeTruthy();
    expect(screen.getByRole('switch', { name: '启用高德' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(
      screen.getByRole('switch', { name: '启用 WeatherAPI' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('switches across devices and security tabs and sends canonical backend keys', async () => {
    const { container } = renderPage();
    const user = userEvent.setup();

    // General tab is active initially with 3-state appearance segmented control
    expect(await screen.findByRole('switch', { name: '色盲友好标记' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: '外观' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: '跟随系统' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const trashKeepTrigger = screen.getByRole('combobox', { name: '回收站保留' });
    expect(trashKeepTrigger.textContent).toContain('14 天');
    await user.click(trashKeepTrigger);
    await user.click(await screen.findByRole('option', { name: '30 天' }));
    expect(mocks.updateSettings).toHaveBeenCalledWith({ trash_keep_days: '30' });
    await user.click(screen.getByRole('radio', { name: '深色' }));
    expect(mocks.setMode).toHaveBeenCalledWith('dark', expect.anything());
    expect(screen.queryByLabelText('天气城市')).toBeNull();

    // Weather tab
    await user.click(screen.getByRole('tab', { name: '天气与通知' }));
    const amapInput = await screen.findByLabelText('高德天气 Key');
    await waitFor(() =>
      expect((screen.getByLabelText('天气城市') as HTMLInputElement).value).toBe('邯郸市成安县'),
    );

    await user.type(amapInput, 'new-amap-key');
    const amapRow = amapInput.parentElement!;
    await user.click(amapRow.querySelector('button:last-child')!);
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({ amap_weather_key: 'new-amap-key' }),
    );

    // Clear amap_weather_key requires confirmation
    await user.click(amapRow.querySelector('button')!);
    expect(await screen.findByText('清除高德天气 Key？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({ amap_weather_key: '' }),
    );

    await user.click(screen.getByRole('switch', { name: '启用高德' }));
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({ weather_amap_enabled: 'true' }),
    );

    // Devices tab
    await user.click(screen.getByRole('tab', { name: '墨水屏设备' }));
    expect(await screen.findByRole('switch', { name: '夜间熄屏' })).toBeTruthy();
    expect(
      (container.querySelector('input[aria-label="扬声器音量"]') as HTMLInputElement).value,
    ).toBe('45');
    expect(screen.getByText(/点击「添加设备」生成凭据后/)).toBeTruthy();

    await user.click(screen.getByRole('switch', { name: '夜间熄屏' }));
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledWith({ night_off: 'false' }));
    await user.click(screen.getByRole('switch', { name: '按键音' }));
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledWith({ sound_keys: 'true' }));
    await user.click(screen.getByRole('switch', { name: '日程闹钟提醒' }));
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({ sound_alarm: 'false' }),
    );

    const leadTrigger = screen.getByRole('combobox', { name: '提前分钟数' });
    expect(leadTrigger.textContent).toContain('提前 15 分钟');
    await user.click(leadTrigger);
    await user.click(await screen.findByRole('option', { name: '提前 30 分钟' }));
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({ alarm_lead_minutes: '30' }),
    );

    // Security tab
    await user.click(screen.getByRole('tab', { name: '备份与安全' }));
    expect(await screen.findByRole('button', { name: '退出当前设备' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '退出所有设备' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '导出 JSON' }).getAttribute('href')).toBe(
      '/api/v2/account/export',
    );
    expect(screen.getByRole('link', { name: '导出全量包' }).getAttribute('href')).toBe(
      '/api/v2/backup/export',
    );
    expect(screen.getByText('自托管升级说明')).toBeTruthy();

    mocks.updateAccount.mockResolvedValueOnce({ display_name: '小王' });
    const nameInput = screen.getByLabelText('显示名称') as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, '小王');
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(mocks.updateAccount).toHaveBeenCalledWith({ display_name: '小王' }));
  });

  it('adds a device and displays copyable server URL, device ID, token, and serial commands', async () => {
    mocks.pairDevice.mockResolvedValue({
      device: { id: 'desk-1', name: '书桌墨水屏', online: false },
      token: 'tok-secret-123',
      server_url: 'https://today.example.com',
      lines: ['SERVER https://today.example.com', 'ID desk-1', 'TOKEN tok-secret-123'],
    });
    renderPage('#devices');
    const user = userEvent.setup();

    const addButtons = await screen.findAllByRole('button', { name: '添加设备' });
    await user.click(addButtons[0]!);

    await user.type(await screen.findByLabelText('设备名称'), '书桌墨水屏');
    await user.type(screen.getByLabelText('设备 ID'), 'desk-1');
    await user.click(screen.getByRole('button', { name: '生成连接信息' }));

    await waitFor(() =>
      expect(mocks.pairDevice).toHaveBeenCalledWith({
        id: 'desk-1',
        name: '书桌墨水屏',
      }),
    );
    expect(await screen.findByText('https://today.example.com')).toBeTruthy();
    expect(screen.getByText('desk-1')).toBeTruthy();
    expect(screen.getByText('tok-secret-123')).toBeTruthy();
    expect(screen.getByText(/Today-XXXX/)).toBeTruthy();
    expect(screen.getByText('USB 串口命令')).toBeTruthy();
  });

  it('rotates a device token after confirmation and opens the credentials dialog', async () => {
    mocks.devices.mockResolvedValue({
      devices: [{ id: 'desk-1', name: '书桌墨水屏', online: true, since: '在线' }],
    });
    mocks.pairDevice.mockResolvedValue({
      device: { id: 'desk-1', name: '书桌墨水屏', online: true },
      token: 'tok-rotated-999',
      server_url: 'https://today.example.com',
    });
    renderPage('#devices');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '更多设备操作：书桌墨水屏' }));
    await user.click(await screen.findByRole('menuitem', { name: '重新生成令牌' }));
    expect(await screen.findByText('重新生成「书桌墨水屏」的令牌？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() =>
      expect(mocks.pairDevice).toHaveBeenCalledWith({
        id: 'desk-1',
        name: '书桌墨水屏',
        rotate: true,
      }),
    );
    expect(await screen.findByText('tok-rotated-999')).toBeTruthy();
    expect(screen.getByText('https://today.example.com')).toBeTruthy();
  });

  it('lets admins create invites and manage members in the users tab', async () => {
    renderPage('#users');
    const user = userEvent.setup();

    expect(await screen.findByText('ABCD1234')).toBeTruthy();
    expect(await screen.findByText('@alice')).toBeTruthy();

    await user.type(screen.getByLabelText('邀请备注'), '测试成员');
    await user.click(screen.getByRole('button', { name: '生成邀请码' }));
    await waitFor(() =>
      expect(mocks.adminCreateInvite).toHaveBeenCalledWith({
        note: '测试成员',
        max_uses: 1,
        expires_in_days: 7,
      }),
    );

    await user.click(screen.getByRole('button', { name: '重置密码' }));
    expect(await screen.findByText('重置 @alice 密码？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() =>
      expect(mocks.adminUpdateUser).toHaveBeenCalledWith('u-alice', { reset_password: true }),
    );
    expect(await screen.findByText('temp-pass-1234')).toBeTruthy();
  });

  it('hides admin-only tabs, weather keys, and backup/update controls for members', async () => {
    mocks.account.mockResolvedValue({
      user_id: 'u-alice',
      username: 'alice',
      display_name: 'Alice',
      role: 'member',
      is_admin: false,
      theme: 'system',
      has_password: true,
    });

    renderPage('#weather');
    const user = userEvent.setup();

    expect(await screen.findByText('管理员已共享')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '用户与邀请' })).toBeNull();
    expect(screen.queryByLabelText('高德天气 Key')).toBeNull();
    expect(screen.getByLabelText('天气城市')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: '账号与安全' }));
    expect(await screen.findByText('@alice')).toBeTruthy();
    expect(screen.queryByText('版本与更新')).toBeNull();
    expect(screen.queryByText('立即备份')).toBeNull();
    expect(screen.getByRole('button', { name: '修改密码' })).toBeTruthy();
  });

  it('renders native grouped list on mobile and navigates into and back from subpages', async () => {
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === '(max-width: 767px)',
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    try {
      renderPage();
      const user = userEvent.setup();

      expect(await screen.findByRole('button', { name: /用户与邀请/ })).toBeTruthy();
      expect(screen.queryByRole('tablist', { name: '设置分组' })).toBeNull();
      expect(screen.getByRole('button', { name: /外观与常规/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /天气与通知/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /墨水屏设备/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /备份与安全/ })).toBeTruthy();

      await user.click(screen.getByRole('button', { name: /用户与邀请/ }));
      expect(await screen.findByRole('button', { name: '设置' })).toBeTruthy();
      expect(await screen.findByText('ABCD1234')).toBeTruthy();
      expect(await screen.findByText('@alice')).toBeTruthy();

      await user.click(screen.getByRole('button', { name: '设置' }));
      expect(await screen.findByRole('button', { name: /外观与常规/ })).toBeTruthy();
      expect(screen.queryByText('ABCD1234')).toBeNull();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });

  it('delegates mobile subpage header and bottom-bar hiding to MobileChromeProvider without duplicate inner header', async () => {
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === '(max-width: 767px)',
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    let latestSubpage: MobileSubpageChrome | null = null;
    function Probe() {
      const { subpage } = useMobileChrome();
      latestSubpage = subpage;
      return null;
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 0 } },
    });

    try {
      render(
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <ConfirmProvider>
              <MobileChromeProvider>
                <Probe />
                <SettingsPage />
              </MobileChromeProvider>
            </ConfirmProvider>
          </TooltipProvider>
        </QueryClientProvider>,
      );

      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /备份与安全/ }));

      await waitFor(() => {
        expect(latestSubpage).toMatchObject({
          title: '备份与安全',
          backLabel: '设置',
          hideBottomBar: true,
        });
      });
      // Inner duplicate return header is suppressed when MobileChromeProvider owns the bar.
      expect(screen.queryByRole('banner')).toBeNull();
      expect(screen.queryByRole('button', { name: '设置' })).toBeNull();

      act(() => {
        latestSubpage?.onBack();
      });

      expect(await screen.findByRole('button', { name: /外观与常规/ })).toBeTruthy();
      await waitFor(() => {
        expect(latestSubpage).toBeNull();
      });
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });

  it('shows server backup label, admin badge, and auto-backup path for admins', async () => {
    mocks.backups.mockResolvedValue({
      backups: [],
      last_local: '2026-12-31 03:00',
      dir: '/data/backups',
      cloud_on: false,
    });

    renderPage('#security');

    expect(await screen.findByText('/data/backups')).toBeTruthy();
    expect(screen.getByText('服务端备份')).toBeTruthy();
    expect(screen.getByText('仅管理员')).toBeTruthy();
    expect(screen.getByText('最近：2026-12-31 03:00')).toBeTruthy();
  });

  it('shows diagnostic logs entry and viewer dialog for admins only', async () => {
    mocks.adminLogs.mockResolvedValue({
      dir: '/data/logs',
      keep_days: 14,
      max_total_mb: 100,
      total_bytes: 4096,
      files: [{ name: 'app.log', size: 4096, mod_time: '2026-12-31T10:00:00Z' }],
      lines: ['2026-12-31T10:00:00Z INFO server started', '2026-12-31T10:01:00Z WARN retry'],
    });
    const user = userEvent.setup();
    const { unmount } = renderPage('#security');

    expect(await screen.findByText('诊断日志')).toBeTruthy();
    expect(await screen.findByText('/data/logs')).toBeTruthy();
    expect(screen.getByText(/自动保留 14 天（上限 100 MB）/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '查看' }));
    expect(await screen.findByText(/INFO server started/)).toBeTruthy();
    unmount();

    mocks.account.mockResolvedValue({
      username: 'alice',
      display_name: 'Alice',
      role: 'member',
      is_admin: false,
    });
    renderPage('#security');
    expect(await screen.findByText('Alice')).toBeTruthy();
    expect(screen.queryByText('诊断日志')).toBeNull();
  });
});
