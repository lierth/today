import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import Onboarding from './Onboarding.svelte';

const { completeOnboarding, testBackendConnection } = vi.hoisted(() => ({
  completeOnboarding: vi.fn(),
  testBackendConnection: vi.fn(),
}));

vi.mock('../mygo', () => ({
  Panel: {
    completeOnboarding,
    testBackendConnection,
  },
}));

vi.mock('../lib/theme', async () => {
  const { writable } = await import('svelte/store');
  return {
    uiStyle: writable('slate'),
    colorBlind: writable(false),
    startTheme: () => () => {},
  };
});

describe('Onboarding window', () => {
  beforeEach(() => {
    completeOnboarding.mockReset().mockResolvedValue({ ok: true, message: 'ok' });
    testBackendConnection.mockReset().mockResolvedValue({ ok: true, message: '连接成功（v2.0.0）' });
  });

  it('validates local password length and mismatch before creating local admin account', async () => {
    render(Onboarding);
    const user = userEvent.setup();

    expect(screen.getByRole('radio', { name: /本地托管/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const userInput = screen.getByLabelText('本地用户名') as HTMLInputElement;
    expect(userInput.value).toBe('admin');

    await user.type(screen.getByLabelText('本地登录密码'), 'short');
    await user.type(screen.getByLabelText('确认本地登录密码'), 'short');
    await user.click(screen.getByRole('button', { name: '创建并进入' }));
    expect((await screen.findByRole('alert')).textContent).toBe('密码至少需要 8 位');
    expect(completeOnboarding).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('本地登录密码'));
    await user.clear(screen.getByLabelText('确认本地登录密码'));
    await user.type(screen.getByLabelText('本地登录密码'), 'strongPass1');
    await user.type(screen.getByLabelText('确认本地登录密码'), 'strongPass2');
    await user.click(screen.getByRole('button', { name: '创建并进入' }));
    expect((await screen.findByRole('alert')).textContent).toBe('两次输入的密码不一致');
    expect(completeOnboarding).not.toHaveBeenCalled();

    await user.clear(userInput);
    await user.type(userInput, 'owner');
    await user.clear(screen.getByLabelText('确认本地登录密码'));
    await user.type(screen.getByLabelText('确认本地登录密码'), 'strongPass1');
    await user.click(screen.getByRole('button', { name: '创建并进入' }));
    expect(completeOnboarding).toHaveBeenCalledWith('local', '', 'owner', 'strongPass1');
  });

  it('switches to remote mode, tests connection, and logs in', async () => {
    render(Onboarding);
    const user = userEvent.setup();

    await user.click(screen.getByRole('radio', { name: /远程后端/ }));
    await user.type(screen.getByLabelText('远程后端地址'), 'https://today.example.com');
    await user.type(screen.getByLabelText('远程用户名'), 'alice');
    await user.type(screen.getByLabelText('远程登录密码'), 'secret123');

    await user.click(screen.getByRole('button', { name: '测试连接' }));
    expect(testBackendConnection).toHaveBeenCalledWith(
      'https://today.example.com',
      'alice',
      'secret123',
    );
    expect((await screen.findByRole('status')).textContent).toContain('连接成功');

    await user.click(screen.getByRole('button', { name: '登录并进入' }));
    expect(completeOnboarding).toHaveBeenCalledWith(
      'remote',
      'https://today.example.com',
      'alice',
      'secret123',
    );
  });

  it('validates missing remote URL and password before logging in', async () => {
    render(Onboarding);
    const user = userEvent.setup();

    await user.click(screen.getByRole('radio', { name: /远程后端/ }));
    await user.click(screen.getByRole('button', { name: '登录并进入' }));
    expect((await screen.findByRole('alert')).textContent).toBe('请先填写远程后端地址');
    expect(completeOnboarding).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('远程后端地址'), 'https://today.example.com');
    await user.click(screen.getByRole('button', { name: '登录并进入' }));
    expect((await screen.findByRole('alert')).textContent).toBe('请输入登录密码');
    expect(completeOnboarding).not.toHaveBeenCalled();
  });
});
