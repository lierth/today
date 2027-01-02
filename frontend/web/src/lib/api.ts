import { translate } from './i18n';
import { reportServerBuild } from './pwa';

/**
 * The one place the page talks to /api/v2 (and /api/version).
 *
 * Every call sends the session cookie (same origin), keeping auth strictly
 * server-managed.
 */

import type {
  AccountPayload,
  AdminUser,
  AlmanacPayload,
  ApiError,
  BackupRecord,
  BoardThemeId,
  BootstrapPayload,
  CalendarPayload,
  CaptureTokenCreated,
  CaptureTokenStatus,
  Category,
  DayEvent,
  DayEventLog,
  DayKind,
  DayPayload,
  DayRepeat,
  DaysPayload,
  Device,
  FocusSession,
  Group,
  Habit,
  HabitGroup,
  HabitLog,
  HabitsPayload,
  HabitStatsPayload,
  HabitSubproject,
  HabitTimer,
  SidebarCounts,
  StatsPayload,
  StatsRange,
  SubCategory,
  SubCurrency,
  SubCycle,
  SubRenewPayload,
  Subscription,
  SubscriptionLog,
  SubscriptionsPayload,
  SubStatus,
  HistoryPayload,
  InboxPayload,
  InviteRecord,
  Item,
  MatrixPayload,
  Priority,
  PushConfigPayload,
  PushSubscribePayload,
  PushSubscriptionRecord,
  QuickAddResult,
  Subtask,
  Tag,
  TimelinePayload,
  TodayPayload,
  UpdateStatusPayload,
  VersionPayload,
  WeatherPayload,
} from '@today/shared';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const HAS_CJK = /[\u4e00-\u9fff]/;

/** Normalize network, timeout, HTTP, and raw errors into friendly localized copy. */
export function formatUserError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 0) {
      return translate('error.network');
    }
    if (err.status === 401) {
      return translate('error.unauthorized');
    }
    if (err.status === 403) {
      return translate('error.forbidden');
    }
    if (HAS_CJK.test(err.message)) {
      return err.message;
    }
    if (err.status === 404) {
      return translate('error.notFound');
    }
    if (err.status >= 500) {
      return translate('error.server');
    }
    return translate('error.failedWithStatus', { status: err.status });
  }

  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return translate('error.generic');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(trimmed)) {
    return translate('error.networkRetry');
  }
  if (/aborterror|aborted|timeout|timed out/i.test(trimmed)) {
    return translate('error.timeout');
  }
  if (HAS_CJK.test(trimmed)) {
    return trimmed;
  }
  return translate('error.generic');
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers:
      body === undefined ? init?.headers : { 'Content-Type': 'application/json', ...init?.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...init,
  }).catch(() => {
    throw new ApiRequestError(0, translate('error.network'));
  });

  reportServerBuild(res.headers.get('X-Today-Build'));

  if (res.status === 401) {
    window.location.href = '/login';
    throw new ApiRequestError(401, translate('error.unauthorizedShort'));
  }

  const text = await res.text();
  const isJSON = res.headers.get('Content-Type')?.includes('application/json') ?? false;
  let data: unknown;
  if (text && isJSON) {
    data = JSON.parse(text) as unknown;
  }
  if (!res.ok) {
    const message =
      (data as ApiError | undefined)?.error ?? translate('error.requestFailed', { status: res.status });
    throw new ApiRequestError(res.status, message);
  }
  return data as T;
}

export interface ItemDraft {
  category_id?: string;
  title?: string;
  description?: string;
  date?: string;
  time?: string;
  rrule?: string;
  raw?: string;
  parsed?: boolean;
  priority?: Priority;
  urgent?: boolean;
  important?: boolean;
  inbox?: boolean;
  reminder_at?: string | null;
  tags?: string[];
  tag_ids?: string[];
}

export interface UndoPath {
  method?: string;
  path: string;
  body?: unknown;
}

export interface ItemPatchBody {
  category_id?: string;
  title?: string;
  description?: string;
  status?: 'open' | 'done' | 'cancelled';
  pinned?: boolean;
  all_day?: boolean;
  rrule?: string;
  date?: string;
  time?: string;
  priority?: Priority;
  urgent?: boolean;
  important?: boolean;
  inbox?: boolean;
  reminder_at?: string | null;
  tag_ids?: string[];
}

export interface SearchFilters {
  category?: string;
  tag?: string;
  status?: string;
  offset?: string;
}

export const api = {
  version: () => call<VersionPayload>('GET', '/api/version', undefined, { cache: 'no-store' }),

  categories: () => call<Category[]>('GET', '/api/v2/categories'),
  saveCategory: (id: string, name: string) =>
    call<Category>(
      id ? 'PATCH' : 'POST',
      id ? `/api/v2/categories/${encodeURIComponent(id)}` : '/api/v2/categories',
      { name },
    ),
  deleteCategory: (id: string) => call('DELETE', `/api/v2/categories/${encodeURIComponent(id)}`),

  tags: () => call<Tag[]>('GET', '/api/v2/tags'),
  createTag: (name: string, color: string) => call<Tag>('POST', '/api/v2/tags', { name, color }),
  updateTag: (id: string, body: Partial<Pick<Tag, 'name' | 'color'>>) =>
    call<Tag>('PATCH', `/api/v2/tags/${encodeURIComponent(id)}`, body),
  deleteTag: (id: string) => call('DELETE', `/api/v2/tags/${encodeURIComponent(id)}`),

  trash: () => call<Item[]>('GET', '/api/v2/trash'),
  deleteForever: (id: string) => call('DELETE', `/api/v2/trash/${encodeURIComponent(id)}`),

  day: () => call<DayPayload>('GET', '/api/v2/day'),
  today: () => call<TodayPayload>('GET', '/api/v2/today'),
  inbox: () => call<InboxPayload>('GET', '/api/v2/inbox'),
  matrix: (opts?: { includeDone?: boolean; categoryId?: string }) => {
    const params = new URLSearchParams();
    params.set('include_done', opts?.includeDone ? '1' : '0');
    if (opts?.categoryId) params.set('category_id', opts.categoryId);
    return call<MatrixPayload>('GET', `/api/v2/matrix?${params.toString()}`);
  },
  calendar: (start: string, end: string) =>
    call<CalendarPayload>(
      'GET',
      `/api/v2/calendar?${new URLSearchParams({ start, end }).toString()}`,
    ),
  almanac: (year: number, span?: '1y' | '3y') => {
    const params = new URLSearchParams({ year: String(year) });
    if (span === '3y') params.set('span', '3y');
    return call<AlmanacPayload>('GET', `/api/v2/calendar/almanac?${params.toString()}`);
  },
  timeline: (from: string, to: string) => {
    const params = new URLSearchParams({ from, to });
    return call<TimelinePayload>('GET', `/api/v2/timeline?${params.toString()}`);
  },

  items: (view: 'today' | 'all' = 'today') =>
    call<{ items: Item[] | null }>('GET', `/api/v2/items?view=${view}`),
  item: (id: string) => call<Item>('GET', `/api/v2/items/${encodeURIComponent(id)}`),
  create: (draft: ItemDraft) => call<Item>('POST', '/api/v2/items', draft),
  patch: (id: string, body: ItemPatchBody) =>
    call<{ item: Item; undo?: UndoPath }>('PATCH', `/api/v2/items/${encodeURIComponent(id)}`, body),
  remove: (id: string) =>
    call<{ undo: string }>('DELETE', `/api/v2/items/${encodeURIComponent(id)}`),
  restore: (id: string) => call<Item>('POST', `/api/v2/items/${encodeURIComponent(id)}/restore`),
  setStatus: (id: string, status: 'open' | 'done' | 'cancelled') =>
    call<Item>('POST', `/api/v2/items/${encodeURIComponent(id)}/status`, { status }),
  carry: (ids: string[] | 'all') =>
    call<{
      moved: number;
      skipped: Record<string, string>;
      undo?: { method: string; path: string };
    }>('POST', '/api/v2/items/carry', {
      ids: ids === 'all' ? [] : ids,
      all: ids === 'all',
    }),
  uncarry: (ids: string[]) => call<{ moved: number }>('POST', '/api/v2/items/uncarry', { ids }),
  reorder: (ids: string[]) => call<{ result: string }>('POST', '/api/v2/items/reorder', { ids }),

  createSubtask: (itemId: string, title: string) =>
    call<Subtask>('POST', `/api/v2/items/${encodeURIComponent(itemId)}/subtasks`, { title }),
  updateSubtask: (
    itemId: string,
    sid: string,
    body: { title?: string; done?: boolean; sort_order?: number },
  ) =>
    call<Subtask>(
      'PATCH',
      `/api/v2/items/${encodeURIComponent(itemId)}/subtasks/${encodeURIComponent(sid)}`,
      body,
    ),
  deleteSubtask: (itemId: string, sid: string) =>
    call(
      'DELETE',
      `/api/v2/items/${encodeURIComponent(itemId)}/subtasks/${encodeURIComponent(sid)}`,
    ),

  parse: (raw: string) => call<QuickAddResult>('POST', '/api/v2/parse', { raw }),
  upcoming: () => call<{ groups: Group[] | null }>('GET', '/api/v2/upcoming'),
  history: () => call<HistoryPayload>('GET', '/api/v2/history'),
  search: (q: string, filters?: SearchFilters) => {
    const params = new URLSearchParams({ q });
    if (filters?.category) params.set('category', filters.category);
    if (filters?.tag) params.set('tag', filters.tag);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.offset) params.set('offset', filters.offset);
    return call<{ groups: Group[] | null; query: string; more: boolean }>(
      'GET',
      `/api/v2/search?${params.toString()}`,
    );
  },

  devices: () => call<{ devices: Device[] | null }>('GET', '/api/v2/devices'),
  deviceSetup: () =>
    call<{ server_url: string; devices_count: number }>('GET', '/api/v2/devices/setup'),
  pairDevice: (body: { id?: string; name: string; code?: string; rotate?: boolean }) =>
    call<{
      device: Device;
      token?: string;
      server_url?: string;
      hint?: string;
      lines?: string[];
    }>('POST', '/api/v2/devices/pair', body),
  renameDevice: (id: string, name: string) =>
    call<{ device: Device; effective_theme?: BoardThemeId }>(
      'PATCH',
      `/api/v2/devices/${encodeURIComponent(id)}`,
      { name },
    ),
  deleteDevice: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/devices/${encodeURIComponent(id)}`),
  factoryResetDevice: (id: string) =>
    call<{ result: string }>('POST', `/api/v2/devices/${encodeURIComponent(id)}/reset`),
  refreshDevice: (id: string) =>
    call<{ result: string }>('POST', `/api/v2/devices/${encodeURIComponent(id)}/refresh`),
  previewSound: (id: string) =>
    call<{ result: string }>('POST', `/api/v2/devices/${encodeURIComponent(id)}/preview-sound`),
  setDeviceTheme: (id: string, theme: BoardThemeId) =>
    call<{ theme: BoardThemeId }>('POST', `/api/v2/devices/${encodeURIComponent(id)}/theme`, {
      theme,
    }),
  uploadFirmware: async (file: File, opts?: { version?: string; push?: boolean }) => {
    const form = new FormData();
    form.append('file', file);
    if (opts?.version) form.append('version', opts.version);
    if (opts?.push) form.append('push', '1');
    const res = await fetch('/api/v2/firmware', {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
    if (res.status === 401) {
      window.location.href = '/login';
      throw new ApiRequestError(401, translate('error.unauthorizedShort'));
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiRequestError(
        res.status,
        data?.error ?? translate('error.uploadFailed', { status: res.status }),
      );
    }
    return (await res.json().catch(() => ({ version: '', pushed: '' }))) as {
      version: string;
      pushed: string;
    };
  },
  backups: () =>
    call<{
      backups: BackupRecord[] | null;
      last_local: string;
      last_cloud?: string;
      dir?: string;
      cloud_on?: boolean;
      cloud_dir?: string;
      error?: string;
    }>('GET', '/api/v2/backups'),
  createBackup: () =>
    call<{
      backups: BackupRecord[] | null;
      last_local: string;
      last_cloud?: string;
      dir?: string;
      cloud_on?: boolean;
      cloud_dir?: string;
      error?: string;
    }>('POST', '/api/v2/backups'),
  restoreBackup: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/v2/backup/restore', {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
    if (res.status === 401) {
      window.location.href = '/login';
      throw new ApiRequestError(401, translate('error.unauthorizedShort'));
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiRequestError(
        res.status,
        data?.error ?? translate('error.uploadFailed', { status: res.status }),
      );
    }
    return (await res.json().catch(() => ({ ok: true }))) as { ok?: boolean; safety_backup?: string };
  },

  settings: () => call<SettingsPayload>('GET', '/api/v2/settings'),
  bootstrap: () => call<WebBootstrapPayload>('GET', '/api/v2/bootstrap'),
  updateSettings: (diff: Record<string, string>) =>
    call<{ settings: Record<string, string> }>('PATCH', '/api/v2/settings', diff),
  weather: () => call<WeatherPayload>('GET', '/api/v2/weather'),
  updateStatus: () => call<UpdateStatusPayload>('GET', '/api/v2/update/status'),
  checkUpdate: () => call<UpdateStatusPayload>('POST', '/api/v2/update/check', {}),
  account: () => call<AccountPayload>('GET', '/api/v2/account'),
  updateAccount: (body: { display_name: string }) =>
    call<AccountPayload>('PATCH', '/api/v2/account', body),
  setPassword: (current: string, next: string) =>
    call<{ result: string }>('POST', '/api/v2/account/password', { current, next }),
  logout: () => call<{ ok?: boolean }>('POST', '/api/v2/account/logout'),
  logoutAll: () => call<{ result: string }>('POST', '/api/v2/account/logout-all'),
  setTheme: (theme: 'system' | 'fixed' | 'light' | 'dark') =>
    call<{ theme: string }>('PUT', '/api/v2/account/theme', { theme }),

  pushConfig: () => call<PushConfigPayload>('GET', '/api/v2/push/config'),
  pushSubscriptions: () => call<PushSubscriptionRecord[]>('GET', '/api/v2/push/subscriptions'),
  savePushSubscription: (payload: PushSubscribePayload) =>
    call<PushSubscriptionRecord>('POST', '/api/v2/push/subscriptions', payload),
  updatePushSubscription: (
    id: string,
    body: Partial<Pick<PushSubscriptionRecord, 'device_name' | 'scopes' | 'enabled'>>,
  ) =>
    call<PushSubscriptionRecord>(
      'PATCH',
      `/api/v2/push/subscriptions/${encodeURIComponent(id)}`,
      body,
    ),
  deletePushSubscription: (id: string) =>
    call('DELETE', `/api/v2/push/subscriptions/${encodeURIComponent(id)}`),
  testPush: (endpointHash?: string) =>
    call<{ sent?: number; result?: string }>('POST', '/api/v2/push/test', {
      endpoint_hash: endpointHash,
    }),

  // Days & Bucket List
  days: () => call<DaysPayload>('GET', '/api/v2/days'),
  createDayEvent: (body: {
    title: string;
    kind: DayKind;
    target_date?: string;
    repeat_rule?: DayRepeat;
    icon?: string;
    color?: string;
    pinned?: boolean;
    remind_days_before?: number;
    done?: boolean;
    notes?: string;
  }) => call<{ event: DayEvent }>('POST', '/api/v2/days', body),
  updateDayEvent: (
    id: string,
    body: Partial<{
      title: string;
      kind: DayKind;
      target_date: string;
      repeat_rule: DayRepeat;
      icon: string;
      color: string;
      pinned: boolean;
      remind_days_before: number;
      done: boolean;
      notes: string;
    }>,
  ) => call<{ event: DayEvent }>('PATCH', `/api/v2/days/${encodeURIComponent(id)}`, body),
  deleteDayEvent: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/days/${encodeURIComponent(id)}`),
  dayHistory: (id: string) =>
    call<{ logs: DayEventLog[] }>('GET', `/api/v2/days/${encodeURIComponent(id)}/history`),
  resetDayEvent: (id: string, body?: { date?: string; note?: string }) =>
    call<{ event: DayEvent; log: DayEventLog }>(
      'POST',
      `/api/v2/days/${encodeURIComponent(id)}/reset`,
      body ?? {},
    ),
  completeDayEvent: (id: string, body?: { date?: string; note?: string }) =>
    call<{ event: DayEvent; log: DayEventLog }>(
      'POST',
      `/api/v2/days/${encodeURIComponent(id)}/complete`,
      body ?? {},
    ),
  deleteDayEventLog: (id: string, logId: string) =>
    call<{ ok: boolean }>(
      'DELETE',
      `/api/v2/days/${encodeURIComponent(id)}/history/${encodeURIComponent(logId)}`,
    ),

  // Subscriptions & Renewals
  subscriptions: () => call<SubscriptionsPayload>('GET', '/api/v2/subscriptions'),
  createSubscription: (body: {
    name: string;
    amount_cents: number;
    currency: SubCurrency;
    cycle: SubCycle;
    next_date: string;
    remind_days_before?: number;
    auto_renew?: boolean;
    category?: SubCategory;
    icon?: string;
    manage_url?: string;
    notes?: string;
  }) => call<{ subscription: Subscription }>('POST', '/api/v2/subscriptions', body),
  updateSubscription: (
    id: string,
    body: Partial<{
      name: string;
      amount_cents: number;
      currency: SubCurrency;
      cycle: SubCycle;
      next_date: string;
      remind_days_before: number;
      auto_renew: boolean;
      status: SubStatus;
      category: SubCategory;
      icon: string;
      manage_url: string;
      notes: string;
    }>,
  ) =>
    call<{ subscription: Subscription }>(
      'PATCH',
      `/api/v2/subscriptions/${encodeURIComponent(id)}`,
      body,
    ),
  renewSubscription: (id: string, body?: SubRenewPayload) =>
    call<{ subscription: Subscription; log: SubscriptionLog }>(
      'POST',
      `/api/v2/subscriptions/${encodeURIComponent(id)}/renew`,
      body ?? {},
    ),
  subscriptionHistory: (id: string) =>
    call<{ logs: SubscriptionLog[] }>(
      'GET',
      `/api/v2/subscriptions/${encodeURIComponent(id)}/history`,
    ),
  deleteSubscriptionLog: (id: string, logId: string) =>
    call<{ ok: boolean }>(
      'DELETE',
      `/api/v2/subscriptions/${encodeURIComponent(id)}/history/${encodeURIComponent(logId)}`,
    ),
  deleteSubscription: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/subscriptions/${encodeURIComponent(id)}`),

  // Quick Capture Bearer Token (Siri / iOS Shortcuts)
  captureTokenStatus: () => call<CaptureTokenStatus>('GET', '/api/v2/capture/token'),
  createCaptureToken: () => call<CaptureTokenCreated>('POST', '/api/v2/capture/token'),
  revokeCaptureToken: () => call<{ ok: boolean }>('DELETE', '/api/v2/capture/token'),

  // Active Focus Session
  focusStatus: () => call<{ focus: FocusSession | null }>('GET', '/api/v2/focus'),
  startFocus: (body: {
    item_id?: string;
    title: string;
    mode: 'countdown' | 'stopwatch';
    duration_sec?: number;
  }) => call<{ focus: FocusSession }>('POST', '/api/v2/focus/start', body),
  stopFocus: () => call<{ ok: boolean }>('POST', '/api/v2/focus/stop'),

  // Habits, Multi-Subprojects, Timers, Stats, Timeline & Media
  habits: (includeArchived = false) =>
    call<HabitsPayload>('GET', `/api/v2/habits${includeArchived ? '?archived=1' : ''}`),
  createHabitGroup: (name: string) =>
    call<{ group: HabitGroup }>('POST', '/api/v2/habits/groups', { name }),
  deleteHabitGroup: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/habits/groups/${encodeURIComponent(id)}`),
  createHabit: (body: {
    group_id?: string;
    name: string;
    description?: string;
    icon?: string;
    color?: string;
    subprojects: Array<
      Partial<Pick<HabitSubproject, 'id' | 'name' | 'kind' | 'unit' | 'step' | 'target' | 'color'>>
    >;
  }) => call<{ habit: Habit }>('POST', '/api/v2/habits', body),
  updateHabit: (
    id: string,
    body: Partial<{
      group_id: string;
      name: string;
      description: string;
      icon: string;
      color: string;
      archived: boolean;
      subprojects: Array<
        Partial<Pick<HabitSubproject, 'id' | 'name' | 'kind' | 'unit' | 'step' | 'target' | 'color'>>
      >;
    }>,
  ) => call<{ habit: Habit }>('PATCH', `/api/v2/habits/${encodeURIComponent(id)}`, body),
  deleteHabit: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/habits/${encodeURIComponent(id)}`),
  checkinHabit: (
    id: string,
    body: {
      date_local?: string;
      note?: string;
      photo_path?: string;
      entries: Array<{ subproject_id: string; value: number; duration_sec?: number }>;
    },
  ) => call<{ logs: HabitLog[] }>('POST', `/api/v2/habits/${encodeURIComponent(id)}/checkin`, body),
  startHabitTimer: (habitId: string, subprojectId: string) =>
    call<{ timer: HabitTimer }>(
      'POST',
      `/api/v2/habits/${encodeURIComponent(habitId)}/timer/start`,
      { subproject_id: subprojectId },
    ),
  stopHabitTimer: (
    habitId: string,
    body: {
      subproject_id: string;
      date_local?: string;
      note?: string;
      photo_path?: string;
      commit?: boolean;
    },
  ) =>
    call<{ duration_sec: number; log?: HabitLog }>(
      'POST',
      `/api/v2/habits/${encodeURIComponent(habitId)}/timer/stop`,
      body,
    ),
  habitStats: (
    id: string,
    params: { range?: 'day' | 'week' | 'month' | 'year' | 'all'; anchor?: string; year?: number },
  ) => {
    const q = new URLSearchParams();
    if (params.range) q.set('range', params.range);
    if (params.anchor) q.set('anchor', params.anchor);
    if (params.year) q.set('year', String(params.year));
    const qs = q.toString();
    return call<HabitStatsPayload>(
      'GET',
      `/api/v2/habits/${encodeURIComponent(id)}/stats${qs ? `?${qs}` : ''}`,
    );
  },
  habitTimeline: (params?: { year?: number; habit_id?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.year) q.set('year', String(params.year));
    if (params?.habit_id) q.set('habit_id', params.habit_id);
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return call<{ logs: HabitLog[] }>('GET', `/api/v2/habits/timeline${qs ? `?${qs}` : ''}`);
  },
  stats: (range: StatsRange, anchor?: string) => {
    const q = new URLSearchParams({ range });
    if (anchor) q.set('anchor', anchor);
    return call<StatsPayload>('GET', `/api/v2/stats?${q.toString()}`);
  },
  counts: () => call<SidebarCounts>('GET', '/api/v2/counts'),
  toggleHabitDay: (habitId: string, date: string) =>
    call<{ checked: boolean; date: string }>(
      'POST',
      `/api/v2/habits/${encodeURIComponent(habitId)}/toggle-day`,
      { date },
    ),
  deleteHabitLog: (logId: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/habits/logs/${encodeURIComponent(logId)}`),
  uploadMedia: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/v2/media', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Today-Client': '1' },
      body: form,
    });
    if (res.status === 401) {
      window.location.href = '/login';
      throw new ApiRequestError(401, translate('error.unauthorizedShort'));
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiRequestError(
        res.status,
        data?.error ?? translate('error.uploadFailed', { status: res.status }),
      );
    }
    return (await res.json()) as { path: string; url: string };
  },

  undo: (undo: UndoPath | string) =>
    typeof undo === 'string'
      ? call<unknown>('POST', undo)
      : call<unknown>(undo.method ?? 'POST', undo.path, undo.body),

  // Admin: multi-user & invite management
  adminUsers: () => call<{ users: AdminUser[] }>('GET', '/api/v2/admin/users'),
  adminUpdateUser: (
    id: string,
    body: {
      username?: string;
      display_name?: string;
      role?: 'admin' | 'member';
      disabled?: boolean;
      reset_password?: boolean;
      new_password?: string;
    },
  ) =>
    call<{ user: AdminUser; password?: string }>(
      'PATCH',
      `/api/v2/admin/users/${encodeURIComponent(id)}`,
      body,
    ),
  adminDeleteUser: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/admin/users/${encodeURIComponent(id)}`),
  adminInvites: () => call<{ invites: InviteRecord[] }>('GET', '/api/v2/admin/invites'),
  adminCreateInvite: (body: { note?: string; max_uses?: number; expires_in_days?: number }) =>
    call<{ invite: InviteRecord }>('POST', '/api/v2/admin/invites', body),
  adminRevokeInvite: (id: string) =>
    call<{ ok: boolean }>('DELETE', `/api/v2/admin/invites/${encodeURIComponent(id)}`),
  adminLogs: (lines = 200) =>
    call<AdminLogsPayload>('GET', `/api/v2/admin/logs?lines=${encodeURIComponent(String(lines))}`),
};

export interface AdminLogsPayload {
  dir: string;
  keep_days: number;
  max_total_mb: number;
  total_bytes: number;
  files: Array<{ name: string; size: number; mod_time: string }>;
  lines: string[];
}

export interface SettingsPayload {
  settings: Record<string, string>;
  zones: string[] | null;
  proxy_summary: string;
  weather: {
    key_set: boolean;
    masked: string;
    detail: string;
    city: string;
    fetched: string;
    source: string;
    disabled: boolean;
  };
  data_note: string;
}

export interface WebBootstrapPayload extends Omit<BootstrapPayload, 'settings'> {
  settings: SettingsPayload;
}
