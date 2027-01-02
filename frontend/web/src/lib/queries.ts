import { useConfirm, ActionCancelled } from '@/components/Confirm';
import { notifyMacHostDataChanged } from '@/components/PushSettings';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, formatUserError, type ItemPatchBody, type SearchFilters, type UndoPath } from './api';
import { consumeBootstrapped } from './bootstrap';
import { clearAppBadge } from './pwa';
import { translate } from './i18n';
import type {
  AccountPayload,
  CalendarPayload,
  DayPayload,
  Device,
  FocusSession,
  Group,
  HistoryPayload,
  InboxPayload,
  Item,
  MatrixPayload,
  QuickAddResult,
  SidebarCounts,
  StatsPayload,
  StatsRange,
  SubRenewPayload,
  TodayPayload,
  WeatherPayload,
} from '@today/shared';

/** One place for the keys, so an invalidation never misses a screen. */
export const keys = {
  today: ['today'] as const,
  day: ['day'] as const,
  items: ['items'] as const,
  inbox: ['inbox'] as const,
  matrix: (includeDone: boolean, categoryId: string) =>
    ['matrix', includeDone, categoryId] as const,
  calendar: (start: string, end: string) => ['calendar', start, end] as const,
  almanac: (year: number, span: '1y' | '3y' = '1y') => ['almanac', year, span] as const,
  timeline: (from: string, to: string) => ['timeline', from, to] as const,
  upcoming: ['upcoming'] as const,
  history: ['history'] as const,
  stats: (range: StatsRange, anchor: string) => ['stats', range, anchor] as const,
  counts: ['counts'] as const,
  search: (q: string, filters?: SearchFilters) => ['search', q, filters] as const,
  trash: ['trash'] as const,
  categories: ['categories'] as const,
  tags: ['tags'] as const,
  devices: ['devices'] as const,
  settings: ['settings'] as const,
  account: ['account'] as const,
  weather: ['weather'] as const,
  days: ['days'] as const,
  dayHistory: (id: string) => ['days', 'history', id] as const,
  subscriptions: ['subscriptions'] as const,
  subscriptionHistory: (id: string) => ['subscriptions', 'history', id] as const,
  habits: ['habits'] as const,
  habitStats: (id: string, range: string, anchor: string, year: number) =>
    ['habit-stats', id, range, anchor, year] as const,
  habitTimeline: (year: number, habitId: string) => ['habit-timeline', year, habitId] as const,
  pushConfig: ['pushConfig'] as const,
  pushSubs: ['pushSubs'] as const,
  focus: ['focus'] as const,
  adminUsers: ['admin', 'users'] as const,
  adminInvites: ['admin', 'invites'] as const,
  item: (id: string) => ['item', id] as const,
};

export function useToday() {
  return useQuery({
    queryKey: keys.today,
    queryFn: () => consumeBootstrapped('today', () => api.today()),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useInbox(enabled = true) {
  return useQuery({
    queryKey: keys.inbox,
    queryFn: api.inbox,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useMatrix(includeDone = false, categoryId = '') {
  return useQuery({
    queryKey: keys.matrix(includeDone, categoryId),
    queryFn: () => api.matrix({ includeDone, categoryId: categoryId || undefined }),
    placeholderData: keepPreviousData,
  });
}

export function useCalendar(start: string, end: string) {
  return useQuery({
    queryKey: keys.calendar(start, end),
    queryFn: () => api.calendar(start, end),
    placeholderData: keepPreviousData,
  });
}

export function useAlmanac(year: number, span: '1y' | '3y' = '1y') {
  return useQuery({
    queryKey: keys.almanac(year, span),
    queryFn: () => api.almanac(year, span),
    staleTime: 60 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useTimeline(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: keys.timeline(from, to),
    queryFn: () => api.timeline(from, to),
    staleTime: 60_000,
    enabled: Boolean(enabled && from && to),
    placeholderData: keepPreviousData,
  });
}

export function useTags() {
  return useQuery({
    queryKey: keys.tags,
    queryFn: () => consumeBootstrapped('tags', () => api.tags()),
    placeholderData: keepPreviousData,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: keys.categories,
    queryFn: () => consumeBootstrapped('categories', () => api.categories()),
    placeholderData: keepPreviousData,
  });
}

export function useUpcoming() {
  return useQuery({
    queryKey: keys.upcoming,
    queryFn: () => api.upcoming(),
    placeholderData: keepPreviousData,
  });
}

export function useHistory() {
  return useQuery({
    queryKey: keys.history,
    queryFn: () => api.history(),
    placeholderData: keepPreviousData,
  });
}

export function useStats(range: StatsRange, anchor = '') {
  return useQuery<StatsPayload>({
    queryKey: keys.stats(range, anchor),
    queryFn: () => api.stats(range, anchor || undefined),
    placeholderData: keepPreviousData,
  });
}

export function useSidebarCounts(enabled = true) {
  return useQuery<SidebarCounts>({
    queryKey: keys.counts,
    queryFn: () => consumeBootstrapped('counts', () => api.counts()),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useSearch(query: string, filters?: SearchFilters) {
  return useQuery({
    queryKey: keys.search(query, filters),
    queryFn: () => api.search(query, filters),
    enabled: Boolean(query.trim() || filters?.category || filters?.tag || filters?.status),
    placeholderData: keepPreviousData,
  });
}

export function useDevices() {
  return useQuery({
    queryKey: keys.devices,
    queryFn: () => consumeBootstrapped('devices', () => api.devices()),
  });
}

export function useSettings() {
  return useQuery({
    queryKey: keys.settings,
    queryFn: () => consumeBootstrapped('settings', () => api.settings()),
  });
}

export function useAccount() {
  return useQuery({
    queryKey: keys.account,
    queryFn: () => consumeBootstrapped('account', () => api.account()),
  });
}

export function useAdminUsers(enabled = true) {
  return useQuery({
    queryKey: keys.adminUsers,
    queryFn: () => api.adminUsers(),
    enabled,
  });
}

export function useAdminInvites(enabled = true) {
  return useQuery({
    queryKey: keys.adminInvites,
    queryFn: () => api.adminInvites(),
    enabled,
  });
}

async function cleanupSessionArtifacts(): Promise<void> {
  clearAppBadge();
  try {
    window.localStorage.removeItem('today-rq-snapshot-v1');
  } catch {
    // Ignore storage access errors.
  }
  try {
    if (typeof caches !== 'undefined') {
      await caches.delete('today-nav-v1');
    }
  } catch {
    // Ignore Cache API errors.
  }
}

export function useLogout() {
  return async () => {
    try {
      await api.logout();
      await cleanupSessionArtifacts();
      window.location.href = '/login';
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };
}

export function useLogoutAll() {
  const confirm = useConfirm();
  return async () => {
    const ok = await confirm(
      translate('queries.logoutAllTitle'),
      translate('queries.logoutAllDesc'),
      true,
    );
    if (!ok) return;
    try {
      await api.logoutAll();
      await cleanupSessionArtifacts();
      window.location.href = '/login';
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };
}

export function useWeather() {
  return useQuery({
    queryKey: keys.weather,
    queryFn: () => api.weather(),
  });
}

export function useDays(enabled = true) {
  return useQuery({
    queryKey: keys.days,
    queryFn: () =>
      consumeBootstrapped('days', () =>
        api.days ? api.days() : Promise.resolve({ today: '', events: [] }),
      ),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useHabits(includeArchived = false, enabled = true) {
  return useQuery({
    queryKey: includeArchived ? ([...keys.habits, 'archived'] as const) : keys.habits,
    queryFn: () => {
      const fetchHabits = () =>
        api.habits
          ? api.habits(includeArchived)
          : Promise.resolve({ today: '', groups: [], habits: [], active_timers: [] });
      return includeArchived ? fetchHabits() : consumeBootstrapped('habits', fetchHabits);
    },
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export type {
  AccountPayload,
  DayPayload,
  Device,
  Group,
  HistoryPayload,
  Item,
  QuickAddResult,
  TodayPayload,
  WeatherPayload,
};

/** Everything a write can change across views. */
export type RefreshScope =
  | 'today'
  | 'items'
  | 'inbox'
  | 'matrix'
  | 'calendar'
  | 'upcoming'
  | 'history'
  | 'search'
  | 'trash';

type QueryClient = ReturnType<typeof useQueryClient>;
type ItemListSnapshot = Array<[readonly unknown[], unknown]>;

function snapshotItemCaches(client: QueryClient): ItemListSnapshot {
  const roots: readonly (readonly unknown[])[] = [
    keys.today,
    keys.inbox,
    ['matrix'],
    ['calendar'],
    keys.upcoming,
    keys.history,
    ['search'],
    ['item'],
  ];
  const entries: ItemListSnapshot = [];
  for (const queryKey of roots) {
    for (const [k, data] of client.getQueriesData({ queryKey })) {
      if (data !== undefined) entries.push([k, data]);
    }
  }
  return entries;
}

function restoreItemCaches(client: QueryClient, snapshot: ItemListSnapshot) {
  for (const [k, data] of snapshot) {
    client.setQueryData(k, data);
  }
}

function mapGroups(
  groups: Group[] | null | undefined,
  id: string,
  updater: (item: Item) => Item | null,
): { next: Group[] | null | undefined; changed: boolean } {
  if (!groups) return { next: groups, changed: false };
  let changed = false;
  const next = groups
    .map((group) => {
      if (!group.Items) return group;
      let groupChanged = false;
      const Items: Item[] = [];
      for (const item of group.Items) {
        if (item.id === id) {
          const updated = updater(item);
          groupChanged = true;
          if (updated) Items.push(updated);
        } else {
          Items.push(item);
        }
      }
      if (!groupChanged) return group;
      changed = true;
      return { ...group, Items };
    })
    .filter((group) => !group.Items || group.Items.length > 0);
  return { next: changed ? next : groups, changed };
}

/**
 * Applies an optimistic update (or removal when returning null) for a single item ID
 * across every cached task list in React Query, returning the first prior item snapshot.
 */
export function updateItemInAllCaches(
  client: QueryClient,
  id: string,
  updater: (item: Item) => Item | null,
): Item | undefined {
  let previous: Item | undefined;
  const capture = (item: Item) => {
    if (!previous) previous = item;
    return updater(item);
  };

  client.setQueryData<TodayPayload>(keys.today, (day) => {
    if (!day) return day;
    let changed = false;
    let doneDelta = 0;
    let totalDelta = 0;
    let nextItems = day.items;
    if (day.items) {
      const idx = day.items.findIndex((it) => it.id === id);
      if (idx !== -1) {
        const old = day.items[idx]!;
        const updated = capture(old);
        changed = true;
        if (!updated) {
          totalDelta = -1;
          if (old.status === 'done') doneDelta = -1;
          nextItems = day.items.filter((it) => it.id !== id);
        } else {
          if (old.status !== 'cancelled' && updated.status === 'cancelled') {
            totalDelta = -1;
            if (old.status === 'done') doneDelta = -1;
          } else if (old.status === 'cancelled' && updated.status !== 'cancelled') {
            totalDelta = 1;
            if (updated.status === 'done') doneDelta = 1;
          } else if (old.status !== 'done' && updated.status === 'done') {
            doneDelta = 1;
          } else if (old.status === 'done' && updated.status !== 'done') {
            doneDelta = -1;
          }
          nextItems = day.items.map((it) => (it.id === id ? updated : it));
        }
      }
    }
    let nextCarried = day.carried;
    if (day.carried) {
      const idx = day.carried.findIndex((it) => it.id === id);
      if (idx !== -1) {
        const old = day.carried[idx]!;
        const updated = capture(old);
        changed = true;
        nextCarried = updated
          ? day.carried.map((it) =>
              it.id === id ? { ...updated, day_label: old.day_label } : it,
            )
          : day.carried.filter((it) => it.id !== id);
      }
    }
    if (!changed) return day;
    return {
      ...day,
      items: nextItems,
      carried: nextCarried,
      done: Math.max(0, day.done + doneDelta),
      total: Math.max(0, day.total + totalDelta),
    };
  });

  client.setQueryData<InboxPayload>(keys.inbox, (inbox) => {
    if (!inbox?.items) return inbox;
    if (!inbox.items.some((it) => it.id === id)) return inbox;
    const next: Item[] = [];
    for (const it of inbox.items) {
      if (it.id === id) {
        const updated = capture(it);
        if (updated) next.push(updated);
      } else {
        next.push(it);
      }
    }
    return { ...inbox, items: next };
  });

  client.setQueriesData<MatrixPayload>({ queryKey: ['matrix'] }, (matrix) => {
    if (!matrix) return matrix;
    let changed = false;
    const mapQuad = (list: Item[] | null) => {
      if (!list || !list.some((it) => it.id === id)) return list;
      changed = true;
      const next: Item[] = [];
      for (const it of list) {
        if (it.id === id) {
          const updated = capture(it);
          if (updated) next.push(updated);
        } else {
          next.push(it);
        }
      }
      return next;
    };
    const q1 = mapQuad(matrix.q1);
    const q2 = mapQuad(matrix.q2);
    const q3 = mapQuad(matrix.q3);
    const q4 = mapQuad(matrix.q4);
    return changed ? { q1, q2, q3, q4 } : matrix;
  });

  client.setQueriesData<CalendarPayload>({ queryKey: ['calendar'] }, (cal) => {
    if (!cal?.days) return cal;
    let changed = false;
    const days = cal.days.map((d) => {
      if (!d.items || !d.items.some((it) => it.id === id)) return d;
      changed = true;
      const next: Item[] = [];
      for (const it of d.items) {
        if (it.id === id) {
          const updated = capture(it);
          if (updated) next.push(updated);
        } else {
          next.push(it);
        }
      }
      return { ...d, items: next };
    });
    return changed ? { ...cal, days } : cal;
  });

  client.setQueryData<{ groups: Group[] | null }>(keys.upcoming, (up) => {
    if (!up) return up;
    const mapped = mapGroups(up.groups, id, capture);
    return mapped.changed ? { ...up, groups: mapped.next ?? null } : up;
  });

  client.setQueryData<HistoryPayload>(keys.history, (hist) => {
    if (!hist) return hist;
    const mapped = mapGroups(hist.groups, id, capture);
    let pastChanged = false;
    let past = hist.past;
    if (hist.past && hist.past.some((it) => it.id === id)) {
      pastChanged = true;
      const next: Item[] = [];
      for (const it of hist.past) {
        if (it.id === id) {
          const updated = capture(it);
          if (updated) next.push(updated);
        } else {
          next.push(it);
        }
      }
      past = next;
    }
    if (!mapped.changed && !pastChanged) return hist;
    return { ...hist, groups: mapped.next ?? null, past };
  });

  client.setQueriesData<{ items: Item[] | null }>({ queryKey: ['search'] }, (res) => {
    if (!res?.items || !res.items.some((it) => it.id === id)) return res;
    const next: Item[] = [];
    for (const it of res.items) {
      if (it.id === id) {
        const updated = capture(it);
        if (updated) next.push(updated);
      } else {
        next.push(it);
      }
    }
    return { ...res, items: next };
  });

  const cachedItem = client.getQueryData<Item>(keys.item(id));
  if (cachedItem) {
    const updated = capture(cachedItem);
    client.setQueryData(keys.item(id), updated ?? undefined);
  }

  return previous;
}

function patchFieldsToItem(item: Item, patch: ItemPatchBody): Item {
  return {
    ...item,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.date !== undefined ? { date_local: patch.date } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.important !== undefined ? { important: patch.important } : {}),
    ...(patch.urgent !== undefined ? { urgent: patch.urgent } : {}),
    ...(patch.category_id !== undefined ? { category_id: patch.category_id } : {}),
    ...(patch.inbox !== undefined ? { inbox: patch.inbox } : {}),
    ...(patch.rrule !== undefined ? { rrule: patch.rrule } : {}),
    ...(patch.reminder_at !== undefined ? { reminder_at: patch.reminder_at } : {}),
  };
}

function markOtherViewsStale(client: QueryClient, activeRoots: ReadonlySet<string>) {
  const all: Array<readonly [string, readonly unknown[]]> = [
    ['today', keys.today],
    ['items', keys.items],
    ['inbox', keys.inbox],
    ['matrix', ['matrix']],
    ['calendar', ['calendar']],
    ['upcoming', keys.upcoming],
    ['history', keys.history],
    ['stats', ['stats']],
    ['counts', keys.counts],
    ['search', ['search']],
    ['trash', ['trash']],
  ];
  for (const [name, key] of all) {
    if (!activeRoots.has(name)) {
      void client.invalidateQueries({ queryKey: key, refetchType: 'none' });
    }
  }
}

export function useRefreshLists() {
  const client = useQueryClient();
  return async (scopes?: RefreshScope[]) => {
    const want = scopes ? new Set(scopes) : null;
    const tasks: Promise<unknown>[] = [];
    const add = (scope: RefreshScope, queryKey: readonly unknown[]) => {
      if (want && !want.has(scope)) return;
      tasks.push(client.invalidateQueries({ queryKey }));
    };
    add('today', keys.today);
    add('items', keys.items);
    add('inbox', keys.inbox);
    add('matrix', ['matrix']);
    add('calendar', ['calendar']);
    add('upcoming', keys.upcoming);
    add('history', keys.history);
    if (!want) {
      tasks.push(client.invalidateQueries({ queryKey: ['stats'] }));
      tasks.push(client.invalidateQueries({ queryKey: keys.counts }));
    }
    add('search', ['search']);
    if (!want) {
      tasks.push(client.invalidateQueries({ queryKey: ['item'], refetchType: 'none' }));
    }
    add('trash', ['trash']);
    notifyMacHostDataChanged();
    await Promise.all(tasks);
  };
}

export function useUndo() {
  const refresh = useRefreshLists();
  return async (undo: UndoPath | string, message: string) => {
    try {
      await api.undo(undo);
      await refresh();
      toast.success(message);
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };
}

/** Flips the row immediately across every cached list and rolls back only that row on failure. */
export function useToggleDone() {
  const client = useQueryClient();
  const undo = useUndo();

  return useMutation({
    mutationFn: (vars: { item: Item; done: boolean }) =>
      api.patch(vars.item.id, { status: vars.done ? 'done' : 'open' }),
    onMutate: async ({ item, done }) => {
      await client.cancelQueries({ queryKey: keys.today });
      updateItemInAllCaches(client, item.id, (row) => ({
        ...row,
        status: done ? 'done' : 'open',
      }));
    },
    onError: (err, { item }) => {
      updateItemInAllCaches(client, item.id, (row) => ({
        ...row,
        status: item.status,
      }));
      toast.error(formatUserError(err));
    },
    onSuccess: (res, { item, done }) => {
      if (res?.undo) {
        const back = res.undo;
        toast(
          done
            ? translate('queries.doneItem', { title: item.title })
            : translate('queries.reopenedItem', { title: item.title }),
          {
            action: {
              label: translate('common.undo'),
              onClick: () => undo(back, translate('common.undone')),
            },
          },
        );
      }
    },
    onSettled: (_res, err) => {
      if (err) {
        void client.invalidateQueries({ queryKey: keys.today });
        return;
      }
      // Mark secondary views stale with zero immediate background network burst,
      // but actively refresh sidebar counts since the rail is always mounted.
      markOtherViewsStale(client, new Set(['today', 'counts']));
      void client.invalidateQueries({ queryKey: keys.today });
      void client.invalidateQueries({ queryKey: keys.counts });
      notifyMacHostDataChanged();
    },
  });
}

/** Updates an item's status (`open` / `done` / `cancelled`) with 0ms optimistic feedback and undo toast. */
export function useSetItemStatus() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (vars: { item: Item; status: 'open' | 'done' | 'cancelled' }) =>
      api.setStatus(vars.item.id, vars.status),
    onMutate: async ({ item, status }) => {
      await client.cancelQueries({ queryKey: keys.today });
      const prev = updateItemInAllCaches(client, item.id, (row) => ({
        ...row,
        status,
      }));
      return { prev };
    },
    onError: (err, { item }, context) => {
      const restoreStatus = context?.prev?.status ?? item.status;
      updateItemInAllCaches(client, item.id, (row) => ({
        ...row,
        status: restoreStatus,
      }));
      toast.error(formatUserError(err));
    },
    onSuccess: (updated, { item, status }) => {
      if (updated?.id) {
        updateItemInAllCaches(client, item.id, () => updated);
      }
      if (status === 'cancelled') {
        const isRecurring = Boolean(item.rrule || item.series_id);
        toast(
          translate(
            isRecurring ? 'queries.skippedOccurrence' : 'queries.abandonedItem',
            { title: item.title },
          ),
          {
            action: {
              label: translate('common.undo'),
              onClick: () => {
                updateItemInAllCaches(client, item.id, (row) => ({
                  ...row,
                  status: item.status,
                }));
                void api
                  .setStatus(item.id, item.status)
                  .then((res) => {
                    if (res?.id) updateItemInAllCaches(client, item.id, () => res);
                    markOtherViewsStale(client, new Set(['counts']));
                    void client.invalidateQueries({ queryKey: keys.today });
                    void client.invalidateQueries({ queryKey: keys.counts });
                  })
                  .catch((err) => {
                    updateItemInAllCaches(client, item.id, (row) => ({
                      ...row,
                      status,
                    }));
                    toast.error(formatUserError(err));
                  });
              },
            },
          },
        );
      } else if (status === 'open' && item.status === 'cancelled') {
        toast.success(translate('queries.reopenedItem', { title: item.title }));
      }
    },
    onSettled: (_res, err) => {
      if (err) {
        void client.invalidateQueries({ queryKey: keys.today });
        return;
      }
      markOtherViewsStale(client, new Set(['today', 'counts']));
      void client.invalidateQueries({ queryKey: keys.counts });
      notifyMacHostDataChanged();
    },
  });
}

export function useItemActions() {
  const toggle = useToggleDone();
  const patch = usePatchItem();
  const remove = useDeleteItem();
  const setStatus = useSetItemStatus();
  const pending = (id: string) =>
    (toggle.isPending && toggle.variables?.item.id === id) ||
    (patch.isPending && patch.variables?.id === id) ||
    (remove.isPending && remove.variables?.id === id) ||
    (setStatus.isPending && setStatus.variables?.item.id === id);
  return (item: Item, onOpen: () => void, moveTomorrowDate?: string) => ({
    item,
    busy: pending(item.id),
    onOpen,
    onToggle: (done: boolean) => toggle.mutate({ item, done }),
    onPin: () => patch.mutate({ id: item.id, patch: { pinned: !item.pinned } }),
    onToggleCancelled: () =>
      setStatus.mutate({ item, status: item.status === 'cancelled' ? 'open' : 'cancelled' }),
    onMoveTomorrow:
      moveTomorrowDate && !item.rrule && !item.series_id
        ? () => patch.mutate({ id: item.id, patch: { date: moveTomorrowDate } })
        : undefined,
    onDelete: () => remove.mutate(item),
  });
}

export function useDeleteItem() {
  const client = useQueryClient();
  const undo = useUndo();
  const confirm = useConfirm();
  return useMutation({
    mutationFn: async (item: Item) => {
      const title = item.rrule
        ? translate('queries.deleteSeriesTitle')
        : item.series_id
          ? translate('queries.deleteOnceTitle')
          : translate('queries.deleteItemTitle', { title: item.title });
      const description = item.rrule
        ? translate('queries.deleteSeriesDesc')
        : item.series_id
          ? translate('queries.deleteOnceDesc')
          : translate('queries.deleteItemDesc');
      const ok = await confirm(title, description, true);
      if (!ok) throw new ActionCancelled();
      // Optimistically remove immediately after confirmation so the row disappears in 0ms.
      const snapshot = snapshotItemCaches(client);
      updateItemInAllCaches(client, item.id, () => null);
      try {
        return await api.remove(item.id);
      } catch (err) {
        restoreItemCaches(client, snapshot);
        throw err;
      }
    },
    onSuccess: (res, item) => {
      markOtherViewsStale(client, new Set(['today', 'trash', 'counts']));
      void client.invalidateQueries({ queryKey: ['trash'], refetchType: 'none' });
      void client.invalidateQueries({ queryKey: keys.today });
      void client.invalidateQueries({ queryKey: keys.counts });
      notifyMacHostDataChanged();
      toast(translate('queries.deletedItem', { title: item.title }), {
        action: {
          label: translate('common.undo'),
          onClick: () => undo(res.undo, translate('common.restored')),
        },
      });
    },
    onError: (err) => {
      if (err instanceof ActionCancelled) return;
      toast.error(formatUserError(err));
    },
  });
}

export function useCarry() {
  const refresh = useRefreshLists();
  const undo = useUndo();
  return useMutation({
    mutationFn: (vars: { ids: string[]; all?: boolean }) => api.carry(vars.all ? 'all' : vars.ids),
    onSuccess: async (res) => {
      await refresh();
      const label =
        res.moved > 0
          ? translate('queries.carriedCount', { count: res.moved })
          : translate('queries.nothingToCarry');
      if (res.undo) {
        const back = res.undo;
        toast(label, {
          action: {
            label: translate('common.undo'),
            onClick: () => undo(back, translate('queries.carryUndone')),
          },
        });
      } else {
        toast(label);
      }
    },
    onError: (err) => toast.error(formatUserError(err)),
  });
}

export function usePatchItem(itemId?: string) {
  const client = useQueryClient();
  const undo = useUndo();
  return useMutation({
    mutationFn: (vars: { id: string; patch: ItemPatchBody }) => api.patch(vars.id, vars.patch),
    onMutate: async (vars) => {
      await client.cancelQueries({ queryKey: keys.item(vars.id) });
      const snapshot = snapshotItemCaches(client);
      const prevItem = client.getQueryData<Item>(keys.item(vars.id));
      updateItemInAllCaches(client, vars.id, (row) => patchFieldsToItem(row, vars.patch));
      return { snapshot, prevItem };
    },
    onError: (err, vars, context) => {
      if (context?.snapshot) {
        restoreItemCaches(client, context.snapshot);
      }
      if (context?.prevItem !== undefined) {
        client.setQueryData(keys.item(vars.id), context.prevItem);
      }
      toast.error(formatUserError(err));
    },
    onSuccess: (res, vars) => {
      if (res?.item) {
        if (itemId) client.setQueryData(keys.item(itemId), res.item);
        updateItemInAllCaches(client, vars.id, () => res.item);
      }
      if (vars.patch.status === 'cancelled' && res?.undo) {
        const back = res.undo;
        toast(translate('queries.cancelledItem'), {
          action: {
            label: translate('common.undo'),
            onClick: () => undo(back, translate('common.restored')),
          },
        });
      }
      const needsActive = vars.patch.date !== undefined || vars.patch.inbox !== undefined;
      if (needsActive) {
        markOtherViewsStale(client, new Set(['today', 'inbox', 'counts']));
        void client.invalidateQueries({ queryKey: keys.today });
        void client.invalidateQueries({ queryKey: keys.inbox });
      } else {
        markOtherViewsStale(client, new Set(['counts']));
      }
      void client.invalidateQueries({ queryKey: keys.counts });
      notifyMacHostDataChanged();
    },
  });
}

export function useReorder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.reorder(ids),
    onMutate: async (ids) => {
      await client.cancelQueries({ queryKey: keys.today });
      const prev = client.getQueryData<TodayPayload>(keys.today);
      client.setQueryData<TodayPayload>(keys.today, (day) => {
        if (!day?.items) return day;
        const byId = new Map(day.items.map((item) => [item.id, item]));
        const next: Item[] = [];
        for (const id of ids) {
          const hit = byId.get(id);
          if (hit) {
            next.push(hit);
            byId.delete(id);
          }
        }
        for (const rest of byId.values()) next.push(rest);
        return { ...day, items: next };
      });
      return { prev };
    },
    onError: (err, _ids, context) => {
      if (context?.prev) client.setQueryData(keys.today, context.prev);
      toast.error(formatUserError(err));
    },
    onSettled: (_res, err) => {
      if (err) void client.invalidateQueries({ queryKey: keys.today });
      else void client.invalidateQueries({ queryKey: keys.today, refetchType: 'none' });
    },
  });
}

export function useFocus() {
  return useQuery({
    queryKey: keys.focus,
    queryFn: () =>
      consumeBootstrapped('focus', () => api.focusStatus()).then((res) =>
        res && 'focus' in (res as Record<string, unknown>)
          ? (res as { focus: FocusSession | null })
          : { focus: (res as unknown as FocusSession | null) ?? null },
      ),
  });
}

export function useStartFocus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      item_id?: string;
      title: string;
      mode: 'countdown' | 'stopwatch';
      duration_sec?: number;
    }) => api.startFocus(body),
    onMutate: async (body) => {
      await client.cancelQueries({ queryKey: keys.focus });
      const prev = client.getQueryData<{ focus: FocusSession | null }>(keys.focus);
      const now = Date.now();
      const dur = body.mode === 'countdown' ? (body.duration_sec ?? 1500) : 0;
      const optimistic: FocusSession = {
        item_id: body.item_id,
        title: body.title,
        mode: body.mode,
        duration_sec: dur,
        started_at: new Date(now).toISOString(),
        ends_at:
          body.mode === 'countdown' ? new Date(now + dur * 1000).toISOString() : undefined,
      };
      client.setQueryData(keys.focus, { focus: optimistic });
      return { prev };
    },
    onSuccess: (res) => {
      client.setQueryData(keys.focus, { focus: res.focus });
    },
    onError: (err, _body, context) => {
      if (context?.prev) client.setQueryData(keys.focus, context.prev);
      toast.error(formatUserError(err));
    },
  });
}

export function useStopFocus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.stopFocus(),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: keys.focus });
      const prev = client.getQueryData<{ focus: FocusSession | null }>(keys.focus);
      client.setQueryData(keys.focus, { focus: null });
      return { prev };
    },
    onError: (err, _vars, context) => {
      if (context?.prev) client.setQueryData(keys.focus, context.prev);
      toast.error(formatUserError(err));
    },
  });
}

export function useSubscriptions() {
  return useQuery({
    queryKey: keys.subscriptions,
    queryFn: () => consumeBootstrapped('subscriptions', () => api.subscriptions()),
  });
}

function invalidateSubscriptions(client: ReturnType<typeof useQueryClient>) {
  notifyMacHostDataChanged();
  void client.invalidateQueries({ queryKey: keys.subscriptions });
  void client.invalidateQueries({ queryKey: keys.counts });
}

export function useCreateSubscription() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.createSubscription>[0]) =>
      api.createSubscription(body),
    onSuccess: () => invalidateSubscriptions(client),
  });
}

export function useUpdateSubscription() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: Parameters<typeof api.updateSubscription>[1];
    }) => api.updateSubscription(id, body),
    onSuccess: () => invalidateSubscriptions(client),
  });
}

export function useRenewSubscription() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (vars: string | { id: string; payload?: SubRenewPayload }) => {
      if (typeof vars === 'string') return api.renewSubscription(vars);
      return api.renewSubscription(vars.id, vars.payload);
    },
    onSuccess: (_res, vars) => {
      const id = typeof vars === 'string' ? vars : vars.id;
      void client.invalidateQueries({ queryKey: keys.subscriptionHistory(id) });
      invalidateSubscriptions(client);
    },
  });
}

export function useDeleteSubscription() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteSubscription(id),
    onSuccess: () => invalidateSubscriptions(client),
  });
}
