import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { installOfflineCache } from './offlineCache';

describe('installOfflineCache', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('hydrates snapshots with updatedAt: 0 so they render immediately and still revalidate', () => {
    window.localStorage.setItem(
      'today-rq-snapshot-v1',
      JSON.stringify([{ key: ['today'], data: { items: [], done: 0, total: 0 } }]),
    );
    const client = new QueryClient();
    const dispose = installOfflineCache(client);

    expect(client.getQueryData(['today'])).toEqual({ items: [], done: 0, total: 0 });
    expect(client.getQueryState(['today'])?.dataUpdatedAt).toBe(0);

    dispose();
  });
});
