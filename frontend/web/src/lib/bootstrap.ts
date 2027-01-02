import type { QueryClient } from '@tanstack/react-query';
import { api, type WebBootstrapPayload } from './api';

export type BootstrapKey =
  | 'today'
  | 'counts'
  | 'categories'
  | 'tags'
  | 'habits'
  | 'days'
  | 'subscriptions'
  | 'devices'
  | 'settings'
  | 'account'
  | 'focus';

const BOOTSTRAP_KEYS: BootstrapKey[] = [
  'today',
  'counts',
  'categories',
  'tags',
  'habits',
  'days',
  'subscriptions',
  'devices',
  'settings',
  'account',
  'focus',
];

let inflight: Promise<WebBootstrapPayload | null> | null = null;
const usedKeys = new Set<BootstrapKey>();

function hydrateBootstrap(client: QueryClient, payload: WebBootstrapPayload) {
  client.setQueryData(['today'], payload.today);
  client.setQueryData(['counts'], payload.counts);
  client.setQueryData(['categories'], payload.categories);
  client.setQueryData(['tags'], payload.tags);
  client.setQueryData(['habits'], payload.habits);
  client.setQueryData(['days'], payload.days);
  if (payload.subscriptions) {
    client.setQueryData(['subscriptions'], payload.subscriptions);
  }
  client.setQueryData(['devices'], payload.devices);
  client.setQueryData(['settings'], payload.settings);
  client.setQueryData(['account'], payload.account);
  client.setQueryData(['focus'], { focus: payload.focus ?? null });
}

/**
 * Triggers a single singleton GET /api/v2/bootstrap request on startup to hydrate
 * all 9 primary cache keys and deduplicate concurrent initial query mounts.
 */
export function prefetchBootstrap(client: QueryClient): Promise<WebBootstrapPayload | null> {
  if (inflight) return inflight;
  if (typeof api.bootstrap !== 'function') {
    return Promise.resolve(null);
  }
  usedKeys.clear();
  const promise = api
    .bootstrap()
    .then((payload) => {
      if (payload) {
        hydrateBootstrap(client, payload);
        for (const k of BOOTSTRAP_KEYS) usedKeys.add(k);
        return payload;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      if (inflight === promise) {
        inflight = null;
      }
    });
  inflight = promise;
  return promise;
}

/**
 * Reuses the in-flight startup bootstrap result for a query key when available,
 * falling back cleanly to the individual endpoint once bootstrap has finished or failed.
 */
export async function consumeBootstrapped<T>(
  key: BootstrapKey,
  fallback: () => Promise<T>,
): Promise<T> {
  if (!inflight || usedKeys.has(key)) {
    return fallback();
  }
  const payload = await inflight;
  if (payload && key in payload && payload[key] !== undefined) {
    return payload[key] as T;
  }
  return fallback();
}

export function resetBootstrapForTests(): void {
  inflight = null;
  usedKeys.clear();
}
