import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebBootstrapPayload } from './api';

const bootstrapMock = vi.hoisted(() => vi.fn());
const todayMock = vi.hoisted(() => vi.fn());
const countsMock = vi.hoisted(() => vi.fn());

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      bootstrap: (...args: unknown[]) => bootstrapMock(...args),
      today: (...args: unknown[]) => todayMock(...args),
      counts: (...args: unknown[]) => countsMock(...args),
    },
  };
});

import { consumeBootstrapped, prefetchBootstrap, resetBootstrapForTests } from './bootstrap';

const SAMPLE_PAYLOAD: WebBootstrapPayload = {
  today: {
    day: { key: '2026-12-31', label: '12月31日', weekday: '周四', lunar: '腊月初三' },
    done: 1,
    total: 2,
    items: [],
    carried: [],
    auto_carry: true,
    board_limit: 5,
    weather: '',
    preview_id: '',
  },
  counts: { today: 1, inbox: 3, upcoming: 4, categories: {}, tags: {} },
  categories: [{ id: 'c1', name: '工作' }],
  tags: [{ id: 't1', name: '重点', color: '#3250d2' }],
  habits: { today: '2026-12-31', groups: [], habits: [], active_timers: [] },
  days: { today: '2026-12-31', events: [] },
  devices: { devices: [] },
  settings: {
    settings: { theme: 'system' },
    zones: ['Asia/Shanghai'],
    proxy_summary: '',
    weather: {
      key_set: false,
      masked: '',
      detail: '',
      city: '',
      fetched: '',
      source: '',
      disabled: false,
    },
    data_note: '',
  },
  account: {
    username: 'admin',
    display_name: '管理员',
    role: 'admin',
    theme: 'system',
    has_password: true,
  },
};

describe('bootstrap hydration', () => {
  afterEach(() => {
    resetBootstrapForTests();
    bootstrapMock.mockReset();
    todayMock.mockReset();
    countsMock.mockReset();
  });

  it('hydrates all 9 keys from a single request and deduplicates in-flight consumers', async () => {
    let resolveReq!: (p: WebBootstrapPayload) => void;
    bootstrapMock.mockReturnValueOnce(
      new Promise<WebBootstrapPayload>((resolve) => {
        resolveReq = resolve;
      }),
    );
    const client = new QueryClient();

    const bootPromise = prefetchBootstrap(client);
    const bootDup = prefetchBootstrap(client);
    expect(bootDup).toBe(bootPromise);

    const todayP = consumeBootstrapped('today', () => todayMock());
    const countsP = consumeBootstrapped('counts', () => countsMock());
    resolveReq(SAMPLE_PAYLOAD);

    const [todayRes, countsRes] = await Promise.all([todayP, countsP, bootPromise]);
    expect(bootstrapMock).toHaveBeenCalledTimes(1);
    expect(todayMock).not.toHaveBeenCalled();
    expect(countsMock).not.toHaveBeenCalled();
    expect(todayRes).toEqual(SAMPLE_PAYLOAD.today);
    expect(countsRes).toEqual(SAMPLE_PAYLOAD.counts);

    expect(client.getQueryData(['today'])).toEqual(SAMPLE_PAYLOAD.today);
    expect(client.getQueryData(['counts'])).toEqual(SAMPLE_PAYLOAD.counts);
    expect(client.getQueryData(['categories'])).toEqual(SAMPLE_PAYLOAD.categories);
    expect(client.getQueryData(['tags'])).toEqual(SAMPLE_PAYLOAD.tags);
    expect(client.getQueryData(['habits'])).toEqual(SAMPLE_PAYLOAD.habits);
    expect(client.getQueryData(['days'])).toEqual(SAMPLE_PAYLOAD.days);
    expect(client.getQueryData(['devices'])).toEqual(SAMPLE_PAYLOAD.devices);
    expect(client.getQueryData(['settings'])).toEqual(SAMPLE_PAYLOAD.settings);
    expect(client.getQueryData(['account'])).toEqual(SAMPLE_PAYLOAD.account);
  });

  it('falls back to individual endpoint when bootstrap fails or is absent', async () => {
    bootstrapMock.mockRejectedValueOnce(new Error('network error'));
    todayMock.mockResolvedValue({ fallback: true });
    const client = new QueryClient();

    const bootP = prefetchBootstrap(client);
    const res = await consumeBootstrapped('today', () => todayMock());
    await bootP;

    expect(res).toEqual({ fallback: true });
    expect(todayMock).toHaveBeenCalledTimes(1);
  });
});
