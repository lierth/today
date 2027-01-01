import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import type { SettingsView } from '../mygo';
import Settings from './Settings.svelte';

const {
  settingsData,
  setSetting,
  setListenPort,
  checkUpdate,
  downloadUpdate,
  installAndRestart,
  copyText,
  settingsReady,
  openURL,
  openPage,
  openWebPath,
  setTheme,
} = vi.hoisted(() => ({
  settingsData: vi.fn(),
  setSetting: vi.fn(),
  setListenPort: vi.fn(),
  checkUpdate: vi.fn(),
  downloadUpdate: vi.fn(),
  installAndRestart: vi.fn(),
  copyText: vi.fn(),
  settingsReady: vi.fn(),
  openURL: vi.fn(),
  openPage: vi.fn().mockResolvedValue(undefined),
  openWebPath: vi.fn().mockResolvedValue(undefined),
  setTheme: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('mygo-runtime', () => ({ isMyGo: () => true }));
vi.mock('../mygo', () => ({
  Panel: {
    settingsData,
    setSetting,
    setListenPort,
    checkUpdate,
    downloadUpdate,
    installAndRestart,
    copyText,
    settingsReady,
    openURL,
    openPage,
    openWebPath,
    discoverBoards: async () => [],
  },
}));
vi.mock('../lib/theme', async () => {
  const { writable } = await import('svelte/store');
  return {
    colorBlind: writable(false),
    theme: writable('system'),
    isDark: writable(false),
    uiStyle: writable('slate'),
    setTheme,
    toggleTheme: vi.fn().mockResolvedValue(undefined),
    loadPrefs: async () => null,
    startTheme: () => () => {},
    watchAccessibility: () => () => {},
  };
});

let data: SettingsView;
beforeEach(() => {
  vi.clearAllMocks();
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
  }
  history.replaceState(null, '', '/settings');
  data = {
    version: '0.2.2',
    settings: { open_at_login: 'false' },
    zones: [],
    devices: [],
    listen_port: '18680',
    listen_note: '',
    update: {
      version: '0.2.2',
      status: '',
      latest: '',
      url: '',
      updating: false,
      ready: false,
      auto_update: true,
      last_check: '',
      state: 'idle',
      progress: 0,
      default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
    },
  } as unknown as SettingsView;
  settingsData.mockImplementation(async () => structuredClone(data));
  setSetting.mockImplementation(async (key: string, value: string) => {
    data.settings[key] = value;
  });
  setListenPort.mockImplementation(async (port: string) => {
    data.listen_port = port;
  });
});

describe('settings save', () => {
  it('reveals the window after its initial settings render', async () => {
    let resolve!: (value: SettingsView) => void;
    settingsData.mockReturnValueOnce(
      new Promise<SettingsView>((done) => {
        resolve = done;
      }),
    );
    render(Settings);
    await waitFor(() => expect(settingsData).toHaveBeenCalledOnce());
    expect(settingsReady).not.toHaveBeenCalled();
    resolve(data);
    await waitFor(() => expect(settingsReady).toHaveBeenCalledOnce());
    expect(screen.getByRole('switch', { name: '开机自启' })).toBeTruthy();
  });

  it('reveals a readable error when initial settings cannot load', async () => {
    settingsData.mockRejectedValueOnce(new Error('读取失败'));
    render(Settings);
    await waitFor(() => expect(settingsReady).toHaveBeenCalledOnce());
    expect(screen.getByRole('alert').textContent).toContain('读取失败');
    expect(screen.getByRole('button', { name: '重新读取' })).toBeTruthy();
  });

  it('opens the workbench settings from the host general tab', async () => {
    render(Settings);
    await userEvent.click(await screen.findByRole('button', { name: '打开工作台设置' }));
    expect(openPage).toHaveBeenCalledWith('/settings');
  });

  it('keeps keyboard tab navigation visible and clears it after pointer input', async () => {
    const { container } = render(Settings);
    const general = screen.getByRole('tab', { name: '本机与菜单栏' });
    const surface = container.querySelector('.window')!;
    expect(surface.classList.contains('keyboard')).toBe(false);
    await fireEvent.keyDown(general, { key: 'ArrowDown' });
    const devices = screen.getByRole('tab', { name: '局域网显示屏' });
    expect(devices.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(devices);
    expect(surface.classList.contains('keyboard')).toBe(true);
    await fireEvent.pointerDown(devices);
    expect(surface.classList.contains('keyboard')).toBe(false);
  });

  it('can toggle login at startup on and off without remaining locked', async () => {
    const user = userEvent.setup();
    render(Settings);
    const toggle = await screen.findByRole('switch', { name: '开机自启' });
    await user.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    expect((toggle as HTMLButtonElement).matches(':disabled')).toBe(false);
    await user.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    expect((toggle as HTMLButtonElement).matches(':disabled')).toBe(false);
    expect(setSetting.mock.calls).toEqual([
      ['open_at_login', 'true'],
      ['open_at_login', 'false'],
    ]);
    expect(screen.queryByText('正在保存')).toBeNull();
  });

  it('allows retry after a failed save and keeps the previous setting', async () => {
    setSetting.mockRejectedValueOnce(new Error('保存失败'));
    const user = userEvent.setup();
    render(Settings);
    const toggle = await screen.findByRole('switch', { name: '开机自启' });
    await user.click(toggle);
    await screen.findByRole('alert');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect((toggle as HTMLButtonElement).matches(':disabled')).toBe(false);
    await user.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('moves the local server to a custom port from the network tab', async () => {
    history.replaceState(null, '', '/settings?tab=network');
    const user = userEvent.setup();
    render(Settings);
    const input = (await screen.findByRole('textbox', { name: '服务端口' })) as HTMLInputElement;
    expect(input.value).toBe('18680');
    await user.clear(input);
    await user.type(input, '8899');
    const apply = screen.getByRole('button', { name: '应用' }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await user.click(apply);
    await waitFor(() => expect(setListenPort).toHaveBeenCalledWith('8899'));
    await waitFor(() => expect(input.value).toBe('8899'));
    expect(apply.disabled).toBe(true);
  });

  it('shows a rejected port error and keeps the entered value', async () => {
    history.replaceState(null, '', '/settings?tab=network');
    setListenPort.mockRejectedValueOnce(new Error('端口无效：99999'));
    const user = userEvent.setup();
    render(Settings);
    const input = (await screen.findByRole('textbox', { name: '服务端口' })) as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '99999');
    await user.click(screen.getByRole('button', { name: '应用' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('端口无效：99999');
    expect(input.value).toBe('99999');
    expect(data.listen_port).toBe('18680');
  });

  it('shows the persisted last check time and result in the about tab', async () => {
    history.replaceState(null, '', '/settings?tab=about');
    data.update = {
      version: '0.5.1',
      status: '已是最新版本',
      latest: '',
      url: '',
      updating: false,
      ready: false,
      auto_update: true,
      last_check: '今天 09:30',
      state: 'idle',
      progress: 0,
      default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
    };
    render(Settings);
    expect(await screen.findByText('已是最新版本')).toBeTruthy();
    expect(screen.getByText('今天 09:30')).toBeTruthy();
  });

  it('refreshes the about tab after a manual update check', async () => {
    history.replaceState(null, '', '/settings?tab=about');
    checkUpdate.mockImplementationOnce(async () => {
      data.update = {
        version: '0.5.1',
        status: '发现新版本 v0.5.2',
        latest: 'v0.5.2',
        url: 'https://example.com/release',
        updating: false,
        ready: false,
        auto_update: true,
        last_check: '今天 09:31',
        state: 'available',
        progress: 0,
        default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
      };
    });
    const user = userEvent.setup();
    render(Settings);
    await user.click(await screen.findByRole('button', { name: '检查更新' }));
    await waitFor(() => expect(checkUpdate).toHaveBeenCalledOnce());
    expect(await screen.findByText('发现新版本 v0.5.2')).toBeTruthy();
    expect(screen.getByRole('button', { name: '下载' })).toBeTruthy();
  });

  it('switches the top button to 安装并重启, hides download, and installs on click once ready', async () => {
    history.replaceState(null, '', '/settings?tab=about');
    installAndRestart.mockResolvedValueOnce(undefined);
    data.update = {
      version: '0.5.1',
      status: '更新 v0.5.2 已就绪，重启即可',
      latest: 'v0.5.2',
      url: 'https://example.com/release',
      updating: false,
      ready: true,
      auto_update: true,
      last_check: '今天 09:32',
      state: 'ready',
      progress: 100,
      default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
    };
    const user = userEvent.setup();
    render(Settings);
    const button = (await screen.findByRole('button', { name: '安装并重启' })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: '下载' })).toBeNull();
    expect(screen.getByText(/更新已下载/)).toBeTruthy();
    await user.click(button);
    expect(installAndRestart).toHaveBeenCalledOnce();
  });

  it('offers the release page instead of auto-download on unsigned builds', async () => {
    history.replaceState(null, '', '/settings?tab=about');
    data.update = {
      version: '0.5.1',
      status: '发现新版本 v0.5.2',
      latest: 'v0.5.2',
      url: 'https://github.com/lierth/today/releases/tag/v0.5.2',
      updating: false,
      ready: false,
      auto_update: false,
      last_check: '今天 09:33',
      state: 'available',
      progress: 0,
      default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
    };
    const user = userEvent.setup();
    render(Settings);
    expect(await screen.findByText('未签名构建暂不可用')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '不可用' })).toBeNull();
    expect(screen.queryByRole('button', { name: '下载' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '打开下载页' }));
    expect(openURL).toHaveBeenCalledWith('https://github.com/lierth/today/releases/tag/v0.5.2');
  });

  it('supports auto-check toggle, full-width update feed reset, and remote server card for remote admin', async () => {
    history.replaceState(null, '', '/settings?tab=about');
    data.backend_mode = 'remote';
    data.remote_is_admin = true;
    data.data_root = '/Users/test/today.db';
    data.update = {
      version: '0.5.1',
      status: '已是最新版本',
      latest: '',
      url: '',
      updating: false,
      ready: false,
      auto_update: true,
      last_check: '今天 09:35',
      state: 'idle',
      progress: 0,
      default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
      remote_version: '0.5.0',
      remote_latest: 'v0.5.2',
      remote_has_update: true,
      remote_status: '远程发现新版本 v0.5.2',
    };
    const user = userEvent.setup();
    render(Settings);

    expect(await screen.findByText('远程服务端')).toBeTruthy();
    expect(screen.getByText('v0.5.0')).toBeTruthy();
    expect(screen.queryByText('/Users/test/today.db')).toBeNull();

    const autoCheck = screen.getByRole('switch', { name: '自动检查更新' });
    await user.click(autoCheck);
    expect(setSetting).toHaveBeenCalledWith('update_auto_check', 'false');

    await user.click(screen.getByRole('button', { name: '恢复默认' }));
    expect(setSetting).toHaveBeenCalledWith(
      'update_feed',
      'https://api.github.com/repos/lierth/today/releases/latest',
    );
    await user.click(screen.getByRole('button', { name: '复制命令' }));
    expect(copyText).toHaveBeenCalledWith('docker compose pull && docker compose up -d');
  });

  it('shows the dual-pane sidebar with 4 host-only tabs and color-blind toggle', async () => {
    const user = userEvent.setup();
    render(Settings);
    const colorBlind = await screen.findByRole('switch', { name: '无障碍色盲模式' });
    await user.click(colorBlind);
    expect(setSetting).toHaveBeenCalledWith('color_blind', 'true');
    const tablist = screen.getByRole('tablist', { name: '设置分组' });
    expect(tablist.getAttribute('aria-orientation')).toBe('vertical');
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(screen.queryByRole('tab', { name: '数据' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '显示与声音' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: '外观' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: '语言' })).toBeNull();
  });

  it('keeps only 4 host tabs in remote mode, routes business prefs to web, and hides server update card for members', async () => {
    openWebPath.mockClear();
    history.replaceState(null, '', '/settings?tab=display');
    data.backend_mode = 'remote';
    data.remote_is_admin = false;
    data.weather_key_set = true;
    data.settings = { open_at_login: 'false', weather_city: '北京' };
    data.update = {
      ...data.update,
      remote_version: '0.5.0',
      remote_latest: 'v0.5.2',
      remote_has_update: true,
    };

    const user = userEvent.setup();
    render(Settings);

    expect(await screen.findByRole('switch', { name: '开机自启' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '数据' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '显示与声音' })).toBeNull();
    expect(screen.getByRole('tab', { name: '本机与菜单栏' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '局域网显示屏' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '连接与网络' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '关于与更新' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '打开工作台设置' }));
    expect(openPage).toHaveBeenCalledWith('/settings');
    await user.click(screen.getByRole('button', { name: '完整网页设置 ↗' }));
    expect(openWebPath).toHaveBeenCalledWith('/settings');

    await user.click(screen.getByRole('tab', { name: '关于与更新' }));
    expect(await screen.findByText('开源仓库')).toBeTruthy();
    expect(screen.queryByText('远程服务端')).toBeNull();
    expect(screen.queryByText('Docker 升级命令')).toBeNull();
  });
});
