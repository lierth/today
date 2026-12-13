import { useConfirm, ActionCancelled } from '@/components/Confirm';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type SearchFilters, type UndoPath } from './api';
import type {
  AccountPayload,
  DayPayload,
  Device,
  Group,
  HistoryPayload,
  Item,
  QuickAddResult,
  TodayPayload,
  WeatherPayload,
} from '@today/shared';

/** One place for the keys, so an invalidation never misses a screen. */
export const keys = {
  today: ['today'] as const,
  day: ['day'] as const,
  items: ['items'] as const,
  upcoming: ['upcoming'] as const,
  history: ['history'] as const,
  search: (q: string, filters?: SearchFilters) => ['search', q, filters] as const,
  devices: ['devices'] as const,
  account: ['account'] as const,
  weather: ['weather'] as const,
  item: (id: string) => ['item', id] as const,
};

export function useToday() {
  return useQuery({
    queryKey: keys.today,
    queryFn: api.today,
    // Pick up changes made on the Mac and roll over at midnight while visible.
    refetchInterval: 30_000,
    refetchOnWindowFocus: 'always',
  });
}

export function useUpcoming() {
  return useQuery({ queryKey: keys.upcoming, queryFn: () => api.upcoming() });
}

export function useHistory() {
  return useQuery({ queryKey: keys.history, queryFn: () => api.history() });
}

export function useSearch(query: string, filters?: SearchFilters) {
  return useQuery({
    queryKey: keys.search(query, filters),
    queryFn: () => api.search(query, filters),
    enabled: Boolean(query.trim() || filters?.category || filters?.status),
  });
}

export function useDevices() {
  return useQuery({ queryKey: keys.devices, queryFn: () => api.devices() });
}

export function useAccount() {
  return useQuery({ queryKey: keys.account, queryFn: () => api.account() });
}

export function useLogoutAll() {
  const confirm = useConfirm();

  return async () => {
    if (!(await confirm('登出所有设备？', '包括这台设备在内，所有设备都需要重新登录。'))) return;
    try {
      await api.logoutAll();
      window.location.href = '/login';
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
}

export function useWeather() {
  return useQuery({ queryKey: keys.weather, queryFn: () => api.weather() });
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

/**
 * Everything a write can change: the day's list, the counts, the upcoming
 * buckets and the history are all derived from the same rows.
 */
export function useRefreshLists() {
  const client = useQueryClient();
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.today }),
      client.invalidateQueries({ queryKey: keys.items }),
      client.invalidateQueries({ queryKey: keys.upcoming }),
      client.invalidateQueries({ queryKey: keys.history }),
      client.invalidateQueries({ queryKey: ['search'] }),
      // PATCH returns the row. Never refetch a just-deleted item as its dialog closes.
      client.invalidateQueries({ queryKey: ['item'], refetchType: 'none' }),
      client.invalidateQueries({ queryKey: ['trash'] }),
    ]);
  };
}

/**
 * The undo is whatever the server handed back — a path, and sometimes a body
 * ("put the pin back to true") — so the toast never has to know what kind of
 * change it is undoing.
 */
export function useUndo() {
  const refresh = useRefreshLists();
  return async (undo: UndoPath | string, message: string) => {
    try {
      await api.undo(undo);
      await refresh();
      toast.success(message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };
}

/** A circular tick that flips at once and goes back if the write fails. */
export function useToggleDone() {
  const client = useQueryClient();
  const refresh = useRefreshLists();
  const undo = useUndo();
  function setDone(id: string, done: boolean) {
    client.setQueryData<TodayPayload>(keys.today, (day) => {
      const row = day?.items?.find((item) => item.id === id);
      if (!day?.items || !row || (row.status === 'done') === done) return day;
      return {
        ...day,
        done: day.done + (done ? 1 : -1),
        items: day.items.map((item) =>
          item.id === id ? { ...item, status: done ? 'done' : 'open' } : item,
        ),
      };
    });
  }

  return useMutation({
    mutationFn: (vars: { item: Item; done: boolean }) =>
      api.patch(vars.item.id, { status: vars.done ? 'done' : 'open' }),
    onMutate: async ({ item, done }) => {
      await client.cancelQueries({ queryKey: keys.today });
      setDone(item.id, done);
    },
    onError: (err, { item }) => {
      setDone(item.id, item.status === 'done');
      toast.error(err.message);
    },
    onSuccess: async (out, vars) => {
      await refresh();
      if (out.undo) {
        toast(vars.done ? '已完成' : '又放回未完成', {
          action: {
            label: '撤销',
            onClick: () => void undo(out.undo!, vars.done ? '已改回未完成' : '已改回完成'),
          },
        });
      }
    },
  });
}

export function useItemActions() {
  const toggle = useToggleDone();
  const patch = usePatchItem();
  const remove = useDeleteItem();

  return (item: Item, onOpen: () => void, tomorrow?: string) => ({
    item,
    onOpen,
    busy: toggle.isPending && toggle.variables?.item.id === item.id,
    onToggle: (done: boolean) => toggle.mutate({ item, done }),
    onPin: () => patch.mutate({ id: item.id, patch: { pinned: !item.pinned } }),
    onMoveTomorrow:
      !item.rrule && !item.series_id && tomorrow
        ? () => patch.mutate({ id: item.id, patch: { date: tomorrow } })
        : undefined,
    onDelete: () => remove.mutate(item),
  });
}

export function useDeleteItem() {
  const confirm = useConfirm();
  const refresh = useRefreshLists();
  const undo = useUndo();
  return useMutation({
    mutationFn: async (item: Item) => {
      const title = item.rrule
        ? '删除这组重复事项？'
        : item.series_id
          ? '只删除这一次？'
          : '删除事项？';
      const scope = item.rrule
        ? '及今天起的重复安排'
        : item.series_id
          ? '（' + item.date_local + '）'
          : '';
      if (!(await confirm(title, `“${item.title}”${scope}将移入回收站，3 天内可以恢复。`)))
        throw new ActionCancelled();
      return api.remove(item.id);
    },
    onSuccess: async (out) => {
      await refresh();
      toast('已删除', {
        description: '已移入回收站，保留 3 天。',
        action: { label: '撤销', onClick: () => void undo(out.undo, '已恢复') },
      });
    },
    onError: (err) => {
      if (!(err instanceof ActionCancelled))
        toast.error(err instanceof Error ? err.message : String(err));
    },
  });
}

export function useCarry() {
  const refresh = useRefreshLists();
  const undo = useUndo();
  return useMutation({
    mutationFn: (vars: { ids: string[]; all?: boolean }) => api.carry(vars.all ? 'all' : vars.ids),
    onSuccess: async (out) => {
      await refresh();
      if (out.moved > 0) {
        const undoPath = out.undo?.path;
        toast(`已移到今天：${out.moved} 项`, {
          action: undoPath
            ? { label: '撤销', onClick: () => void undo(undoPath, '已放回') }
            : undefined,
        });
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });
}

export function usePatchItem(itemId?: string) {
  const client = useQueryClient();
  const refresh = useRefreshLists();
  const undo = useUndo();
  return useMutation({
    // Send field autosaves in order before the final edit closes the dialog.
    scope: itemId ? { id: itemId } : undefined,
    mutationFn: (vars: { id: string; patch: Parameters<typeof api.patch>[1] }) =>
      api.patch(vars.id, vars.patch),
    onSuccess: async (out, vars) => {
      client.setQueryData(keys.item(vars.id), out.item);
      await refresh();
      if (!out.undo) return;
      // A pin or a move: the server sent back the fields that changed.
      const what =
        vars.patch.pinned !== undefined
          ? vars.patch.pinned
            ? '已置顶'
            : '已取消置顶'
          : `已改到 ${out.item.date_local}`;
      toast(what, {
        action: { label: '撤销', onClick: () => void undo(out.undo!, `${what} · 已撤销`) },
      });
    },
    onError: (err) => {
      if (!itemId) toast.error(err.message);
    },
  });
}

/** Drag-reorder: the list is optimistic, the write follows in the new order. */
export function useReorder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.reorder(ids),
    onMutate: async (ids) => {
      await client.cancelQueries({ queryKey: keys.today });
      const before = client.getQueryData<TodayPayload>(keys.today);
      if (before) {
        const rank = new Map(ids.map((id, index) => [id, index]));
        const rows = [...(before.items ?? [])].sort(
          (a, b) => (rank.get(a.id) ?? a.sort_key) - (rank.get(b.id) ?? b.sort_key),
        );
        client.setQueryData<TodayPayload>(keys.today, { ...before, items: rows });
      }
      return { before };
    },
    onError: (err, _ids, context) => {
      if (context?.before) client.setQueryData(keys.today, context.before);
      toast.error(err instanceof Error ? err.message : String(err));
    },
    onSettled: () => void client.invalidateQueries({ queryKey: keys.today }),
  });
}
