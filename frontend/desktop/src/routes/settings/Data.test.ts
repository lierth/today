import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import Data from './Data.svelte';
import type { SettingsView } from '../../mygo';

const { confirmRestore, chooseFirmware, uploadFirmware, pushFirmware } = vi.hoisted(() => ({
  confirmRestore: vi.fn(),
  chooseFirmware: vi.fn(),
  uploadFirmware: vi.fn(),
  pushFirmware: vi.fn(),
}));
vi.mock('../../mygo', () => ({
  Panel: { confirmRestore, chooseFirmware, uploadFirmware, pushFirmware },
}));

describe('backup selection', () => {
  it('shows the action target and updates it when that backup disappears', async () => {
    const backup = (name: string) => ({ name, when: name, where: '本机', size: '1 KB' });
    const data = { settings: {}, backups: [backup('new.db'), backup('old.db')] } as SettingsView;
    const view = render(Data, { props: { data, reload: vi.fn() } });
    const select = screen.getByRole('combobox', { name: '选择备份' }) as HTMLSelectElement;
    const user = userEvent.setup();

    await waitFor(() => expect(select.value).toBe('new.db'));
    await user.selectOptions(select, 'old.db');
    await user.click(screen.getByRole('button', { name: '恢复' }));
    expect(confirmRestore).toHaveBeenLastCalledWith('old.db');

    await view.rerender({ data: { ...data, backups: [backup('new.db')] } });
    await waitFor(() => expect(select.value).toBe('new.db'));
    await user.click(screen.getByRole('button', { name: '恢复' }));
    expect(confirmRestore).toHaveBeenLastCalledWith('new.db');

    await view.rerender({ data: { ...data, backups: [] } });
    await waitFor(() => expect(select.value).toBe(''));
    expect((screen.getByRole('button', { name: '恢复' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('rejects a merged image in the OTA picker', async () => {
    chooseFirmware.mockResolvedValueOnce('/tmp/today-rlcd-merged.bin');
    const data = { settings: {}, backups: [] } as unknown as SettingsView;
    render(Data, { props: { data, reload: vi.fn() } });

    await userEvent.click(screen.getByRole('button', { name: '选择文件' }));

    expect(screen.getByRole('alert').textContent).toContain('USB 合并镜像');
    expect(screen.queryByRole('textbox', { name: '固件版本' })).toBeNull();
  });

  it('keeps push enabled after staging until the refreshed settings arrive', async () => {
    chooseFirmware.mockResolvedValueOnce('/tmp/firmware.bin');
    uploadFirmware.mockResolvedValueOnce('1.2.3');
    pushFirmware.mockResolvedValueOnce('1.2.3');
    const data = {
      version: '1.2.3',
      firmware: '',
      settings: {},
      backups: [],
    } as unknown as SettingsView;
    render(Data, { props: { data, reload: vi.fn() } });

    await userEvent.click(screen.getByRole('button', { name: '选择文件' }));
    await userEvent.click(await screen.findByRole('button', { name: '上传' }));
    await waitFor(() => expect(uploadFirmware).toHaveBeenCalledWith('/tmp/firmware.bin', '1.2.3'));

    const push = screen.getByRole('button', { name: '推送升级' }) as HTMLButtonElement;
    await waitFor(() => expect(push.disabled).toBe(false));
    await userEvent.click(push);
    expect(pushFirmware).toHaveBeenCalledOnce();
  });
});
