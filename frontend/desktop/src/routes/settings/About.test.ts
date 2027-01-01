import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import About from './About.svelte';
import type { SettingsView } from '../../mygo';

const { checkUpdate, downloadUpdate, installAndRestart, openURL, copyText } = vi.hoisted(() => ({
  checkUpdate: vi.fn(),
  downloadUpdate: vi.fn(),
  installAndRestart: vi.fn(),
  openURL: vi.fn(),
  copyText: vi.fn(),
}));

vi.mock('../../mygo', () => ({
  Panel: {
    checkUpdate,
    downloadUpdate,
    installAndRestart,
    openURL,
    copyText,
  },
}));
vi.mock('../../lib/theme', async () => {
  const { writable } = await import('svelte/store');
  return { uiStyle: writable('slate'), colorBlind: writable(false) };
});

function makeSettings(overrides: Partial<SettingsView> = {}): SettingsView {
  return {
    version: '1.2.0',
    dev: false,
    settings: {},
    devices: [],
    backups: [],
    backup_error: '',
    last_local: '',
    last_cloud: '',
    cloud_on: false,
    update: {
      latest: '',
      url: '',
      auto_update: false,
      ready: false,
      updating: false,
      state: 'idle',
      progress: 0,
      status: '已是最新版本',
      last_check: '13:40',
      default_feed: 'https://api.github.com/repos/lierth/today/releases/latest',
      error: '',
    },
    firmware: '',
    zones: [],
    local_net: '',
    proxy_summary: '',
    listen_port: '',
    listen_note: '',
    data_root: '/Users/demo/Library/Application Support/Today',
    data_note: '',
    source_url: 'https://github.com/lierth/today',
    backend_mode: 'local',
    ...overrides,
  } as SettingsView;
}

describe('About settings', () => {
  beforeEach(() => {
    checkUpdate.mockReset();
    downloadUpdate.mockReset();
    installAndRestart.mockReset();
    openURL.mockReset().mockResolvedValue(undefined);
    copyText.mockReset().mockResolvedValue(undefined);
  });

  it('shows 检查中 instead of 下载中 when state=checking and updating=true', () => {
    const data = makeSettings({
      update: {
        ...makeSettings().update,
        state: 'checking',
        updating: true,
        status: '正在检查更新…',
      },
    });
    render(About, { props: { data, save: vi.fn(), reload: vi.fn() } });
    const btn = screen.getByRole('button', { name: '检查中' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '下载中' })).toBeNull();
    expect(screen.getByText('正在检查更新')).toBeTruthy();
  });

  it('shows 下载中 and renders progress bar when state=downloading', () => {
    const data = makeSettings({
      update: {
        ...makeSettings().update,
        latest: '1.3.0',
        auto_update: true,
        state: 'downloading',
        updating: true,
        progress: 45,
        status: '正在下载更新',
      },
    });
    render(About, { props: { data, save: vi.fn(), reload: vi.fn() } });
    const btns = screen.getAllByRole('button', { name: '下载中' }) as HTMLButtonElement[];
    expect(btns[0]?.disabled).toBe(true);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('45');
    expect(screen.getByText('45%')).toBeTruthy();
  });

  it('opens the repository URL and copies the full local data path', async () => {
    const data = makeSettings();
    render(About, { props: { data, save: vi.fn(), reload: vi.fn() } });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '打开开源仓库 lierth/today' }));
    expect(openURL).toHaveBeenCalledWith('https://github.com/lierth/today');

    const pathBtn = screen.getByRole('button', { name: '复制本地数据路径' });
    expect(pathBtn.textContent).toContain('~/Library/Application Support/Today');
    await user.click(pathBtn);
    expect(copyText).toHaveBeenCalledWith('/Users/demo/Library/Application Support/Today');
    expect((await screen.findAllByText('已复制')).length).toBeGreaterThanOrEqual(1);
    const statusToast = screen.getByRole('status');
    expect(statusToast.closest('.toast-host')).not.toBeNull();
  });

  it('shows dismissible floating alert toast when an action fails', async () => {
    copyText.mockRejectedValueOnce(new Error('剪贴板不可用'));
    render(About, { props: { data: makeSettings(), save: vi.fn(), reload: vi.fn() } });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '复制本地数据路径' }));
    const alertToast = await screen.findByRole('alert');
    expect(alertToast.textContent).toContain('剪贴板不可用');
    expect(alertToast.closest('.toast-host')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
