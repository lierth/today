import type { QueryClient } from '@tanstack/react-query';

const SNAPSHOT_KEY = 'today-rq-snapshot-v1';
const PERSIST_ROOTS = new Set([
  'today',
  'counts',
  'inbox',
  'matrix',
  'calendar',
  'categories',
  'tags',
  'habits',
  'days',
  'settings',
]);

interface SnapshotEntry {
  key: unknown[];
  data: unknown;
}

function readSnapshot(): SnapshotEntry[] {
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SnapshotEntry[]) : [];
  } catch {
    return [];
  }
}

function writeSnapshot(entries: SnapshotEntry[]) {
  try {
    window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(entries.slice(0, 24)));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Hydrates and persists lightweight React Query snapshots to localStorage so
 * offline / unreachable sessions stay readable instead of blanking out.
 */
export function installOfflineCache(client: QueryClient) {
  if (typeof window === 'undefined') return () => {};

  for (const entry of readSnapshot()) {
    if (Array.isArray(entry.key) && entry.data !== undefined) {
      // Mark hydrated snapshots stale immediately so 0ms instant render still revalidates in background.
      client.setQueryData(entry.key, entry.data, { updatedAt: 0 });
    }
  }

  let timer: number | null = null;
  const flush = () => {
    timer = null;
    const queries = client.getQueryCache().getAll();
    const entries: SnapshotEntry[] = [];
    for (const q of queries) {
      const root = q.queryKey[0];
      if (typeof root !== 'string' || !PERSIST_ROOTS.has(root)) continue;
      if (q.state.status === 'success' && q.state.data !== undefined) {
        entries.push({ key: [...q.queryKey], data: q.state.data });
      }
    }
    writeSnapshot(entries);
  };

  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated') return;
    const root = event.query.queryKey[0];
    if (typeof root !== 'string' || !PERSIST_ROOTS.has(root)) return;
    if (event.query.state.status !== 'success') return;
    if (timer !== null) return;
    timer = window.setTimeout(flush, 600);
  });

  return () => {
    unsubscribe();
    if (timer !== null) window.clearTimeout(timer);
  };
}
