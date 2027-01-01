import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from './Confirm';
import { QuickCaptureSettings } from './QuickCaptureSettings';

const statusSpy = vi.fn();
const createSpy = vi.fn();
const revokeSpy = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      captureTokenStatus: () => statusSpy(),
      createCaptureToken: () => createSpy(),
      revokeCaptureToken: () => revokeSpy(),
    },
  };
});

describe('QuickCaptureSettings', () => {
  afterEach(() => {
    statusSpy.mockReset();
    createSpy.mockReset();
    revokeSpy.mockReset();
  });

  it('generates a one-time token and expands the 3-step Shortcuts guide', async () => {
    statusSpy.mockResolvedValue({
      configured: false,
      endpoint: 'https://today.example.com/api/v2/capture',
    });
    createSpy.mockResolvedValue({
      token: 'tdc_secret_plaintext_123',
      prefix: 'tdc_secret...',
      created_at: '2027-01-01T10:00:00Z',
      endpoint: 'https://today.example.com/api/v2/capture',
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <QuickCaptureSettings />
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    const genBtn = await screen.findByRole('button', { name: '生成速记 Token' });
    fireEvent.click(genBtn);

    expect(await screen.findByText('tdc_secret_plaintext_123')).toBeTruthy();
    expect(screen.getByText('https://today.example.com/api/v2/capture')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'iOS 快捷指令 3 步配置' }));
    expect(screen.getByText(/Authorization: Bearer/)).toBeTruthy();
  });
});
