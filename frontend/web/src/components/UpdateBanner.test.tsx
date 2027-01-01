import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from './UpdateBanner';

const mocks = vi.hoisted(() => ({
  checkServerVersion: vi.fn<() => Promise<string | null>>(),
  clearLegacyCachesAndReload: vi.fn<() => Promise<void>>(),
}));

vi.mock('@/lib/pwa', () => ({
  checkServerVersion: mocks.checkServerVersion,
  clearLegacyCachesAndReload: mocks.clearLegacyCachesAndReload,
}));

describe('UpdateBanner', () => {
  beforeEach(() => {
    mocks.checkServerVersion.mockReset();
    mocks.clearLegacyCachesAndReload.mockReset().mockResolvedValue(undefined);
  });

  it('renders in-flow without fixed positioning and supports reload and dismiss', async () => {
    mocks.checkServerVersion.mockResolvedValue('build-new');
    render(<UpdateBanner />);

    const banner = await screen.findByRole('status');
    expect(banner.textContent).toContain('发现新版本，刷新即可使用');
    expect(banner.className).not.toContain('fixed');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '立即刷新' }));
    expect(mocks.clearLegacyCachesAndReload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '稍后提醒' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
