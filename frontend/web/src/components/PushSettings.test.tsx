import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PushSettings, type MacNativeNotifyBridge } from './PushSettings';

function renderWithQuery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PushSettings />
    </QueryClientProvider>,
  );
}

describe('PushSettings macOS native notify bridge', () => {
  afterEach(() => {
    delete window.__TODAY_MAC_NOTIFY__;
  });

  it('renders native macOS controls and dispatches test/scope/open-settings actions', async () => {
    const dispatch = vi.fn();
    const bridge: MacNativeNotifyBridge = {
      supported: true,
      enabled: true,
      scopes: ['reminder', 'overdue'],
      denied: true,
      lastTest: '',
      lastTestSeq: 0,
      dispatch,
    };
    window.__TODAY_MAC_NOTIFY__ = bridge;

    const user = userEvent.setup();
    renderWithQuery();

    expect(screen.getByText('macOS 原生通知')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '发送测试通知' }));
    expect(dispatch).toHaveBeenCalledWith('test');

    await user.click(screen.getByRole('button', { name: '设备告警' }));
    expect(dispatch).toHaveBeenCalledWith('set', {
      enabled: '1',
      scopes: 'reminder,overdue,device',
    });

    await user.click(screen.getByRole('button', { name: '打开系统通知设置' }));
    expect(dispatch).toHaveBeenCalledWith('open-settings');

    // Simulate host emitting completion for the test notification.
    act(() => {
      window.dispatchEvent(
        new CustomEvent('today:mac-notify-state', {
          detail: { ...bridge, lastTest: 'ok', lastTestSeq: 1 },
        }),
      );
    });
    expect(screen.getByRole('button', { name: '发送测试通知' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('enables native macOS notifications with default scopes when disabled', async () => {
    const dispatch = vi.fn();
    window.__TODAY_MAC_NOTIFY__ = {
      supported: true,
      enabled: false,
      scopes: [],
      dispatch,
    };

    const user = userEvent.setup();
    renderWithQuery();

    await user.click(screen.getByRole('button', { name: '开启本机通知' }));
    expect(dispatch).toHaveBeenCalledWith('set', {
      enabled: '1',
      scopes: 'reminder,overdue,device',
    });
  });

  it('falls back to browser Web Push UI when bridge is absent', () => {
    renderWithQuery();
    expect(screen.queryByText('macOS 原生通知')).toBeNull();
    expect(screen.getByText('当前浏览器不支持 Web Push。')).toBeTruthy();
  });
});
