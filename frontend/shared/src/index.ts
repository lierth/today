/**
 * The shapes /api/v2 answers with.
 *
 * Mirrors DESIGN.md section 2 and the JSON tags of internal/store and
 * internal/server so API mismatches fail at compile time.
 */

export type ItemStatus = 'open' | 'done' | 'cancelled';

export type Priority = 0 | 1 | 2 | 3;

export type QuadrantKey = 'q1' | 'q2' | 'q3' | 'q4';

export type BoardThemeId =
  | 'desk-split'
  | 'swiss-clock'
  | 'bento-ink'
  | 'timeline'
  | 'life-board'
  | 'zen-paper'
  | 'dense-list';

export interface Subtask {
  id: string;
  item_id: string;
  title: string;
  done: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export interface Category {
  id: string;
  name: string;
}

export interface Item {
  category_id?: string;
  deleted_at?: string;
  id: string;
  title: string;
  description?: string;
  all_day: boolean;
  starts_at?: string;
  due_at?: string;
  date_local: string;
  status: ItemStatus;
  pinned: boolean;
  rrule?: string;
  series_id?: string;
  sort_key: number;
  carried_from?: string;
  manual_rank?: number;
  priority?: Priority;
  urgent?: boolean;
  important?: boolean;
  inbox?: boolean;
  reminder_at?: string | null;
  reminder_sent_at?: string | null;
  subtasks?: Subtask[] | null;
  tags?: Tag[] | null;
  created_at: string;
  updated_at: string;
}

export interface Day {
  key: string;
  label: string;
  weekday: string;
  lunar: string;
  lunar_tag?: string;
}

export interface Group {
  Label: string;
  Items: Item[] | null;
}

export interface CarriedItem extends Item {
  day_label: string;
}

export interface TodayPayload {
  day: Day;
  items: Item[] | null;
  total: number;
  done: number;
  carried: CarriedItem[] | null;
  auto_carry: boolean;
  board_limit: number;
  weather: string;
  preview_id: string;
}

export interface DayPayload extends Day {
  lunar_tag?: string;
  progress: string;
  total: number;
  done: number;
  weather: string;
}

export interface InboxPayload {
  items: Item[] | null;
}

export interface MatrixPayload {
  q1: Item[] | null;
  q2: Item[] | null;
  q3: Item[] | null;
  q4: Item[] | null;
}

export interface CalendarDay {
  date: string;
  lunar?: string;
  lunar_label?: string;
  lunar_day?: string;
  solar_term?: string;
  festival?: string;
  holiday_name?: string;
  holiday_kind?: 'off' | 'work' | '';
  items: Item[] | null;
}

export interface AlmanacEvent {
  date: string;
  title: string;
  kind: 'solar_term' | 'festival';
  holiday_kind?: 'off' | 'work' | '';
}

export interface HolidayBreak {
  name: string;
  start_date: string;
  end_date: string;
  days_count: number;
  days_until: number;
  active: boolean;
}

export interface CaptureTokenStatus {
  configured: boolean;
  prefix?: string;
  created_at?: string;
  endpoint: string;
}

export interface CaptureTokenCreated {
  token: string;
  prefix: string;
  created_at: string;
  endpoint: string;
}

export interface FocusSession {
  item_id?: string;
  title: string;
  mode: 'countdown' | 'stopwatch';
  duration_sec: number;
  started_at: string;
  ends_at?: string;
}

export interface AlmanacPayload {
  year: number;
  from: string;
  to: string;
  events: AlmanacEvent[];
  next_holiday?: HolidayBreak | null;
}

export interface TimelineTaskItem {
  id: string;
  title: string;
  done: boolean;
  due_time?: string;
  pinned?: boolean;
}

export interface TimelineTaskDay {
  date: string;
  done_count: number;
  open_count: number;
  top_title?: string;
  items: TimelineTaskItem[];
}

export interface TimelinePayload {
  today: string;
  from: string;
  to: string;
  earliest_year: number;
  almanac: AlmanacEvent[];
  next_holiday?: HolidayBreak | null;
  task_days: TimelineTaskDay[];
}

export interface BackupRecord {
  name: string;
  size: number;
  when: string;
  where: string;
}

export interface CalendarPayload {
  days: CalendarDay[] | null;
  next_holiday?: HolidayBreak | null;
}

export type TagKind = 'date' | 'time' | 'repeat' | 'category' | 'priority';

export interface QuickAddTag {
  kind: TagKind;
  label: string;
  /** The slice of the draft the chip stands for; the × deletes exactly this. */
  text: string;
}

export interface QuickAddResult {
  title: string;
  date: string;
  time: string;
  rrule: string;
  tags: QuickAddTag[] | null;
}

export interface Device {
  id: string;
  name: string;
  panel_w: number;
  panel_h: number;
  row_h: number;
  font_size: number;
  battery_mv?: number;
  temp_c?: number;
  humidity?: number;
  last_seen_at?: string;
  created_at: string;
  online: boolean;
  battery_label: string;
  climate: string;
  since: string;
  firmware: string;
  city: string;
  preview: boolean;
  theme?: BoardThemeId;
  effective_theme?: BoardThemeId;
}

export interface HistoryPayload {
  groups: Group[] | null;
  past: Item[] | null;
  done_this_week: number;
  done_last_week: number;
}

export interface WeatherPayload {
  line: string;
  city: string;
  key_set: boolean;
}

export interface AccountPayload {
  user_id?: string;
  username?: string;
  display_name?: string;
  role?: 'admin' | 'member';
  is_admin?: boolean;
  theme: 'system' | 'fixed' | 'light' | 'dark';
  language?: LanguageMode;
  has_password: boolean;
}

export interface AdminUser {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'member';
  disabled: boolean;
  created_at: string;
  last_login_at?: string;
}

export interface InviteRecord {
  id: string;
  code: string;
  note: string;
  created_by: string;
  max_uses: number;
  used_count: number;
  expires_at?: string;
  revoked_at?: string;
  last_used_by?: string;
  created_at: string;
  active: boolean;
  register_url: string;
}

export interface VersionPayload {
  version: string;
  build_id: string;
}

export interface UpdateStatusPayload {
  version: string;
  latest: string;
  has_update: boolean;
  url: string;
  checked_at: string;
  status: string;
  error?: string;
  deploy_mode: string;
}

export interface PushConfigPayload {
  supported: boolean;
  public_key: string;
}

export interface PushSubscriptionRecord {
  id: string;
  endpoint_hash: string;
  device_name: string;
  scopes: string[];
  enabled: boolean;
  updated_at: string;
}

export interface PushSubscribePayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  device_name: string;
  scopes: string[];
}

export type DayKind = 'countdown' | 'countup' | 'bucket';
export type DayRepeat = 'none' | 'weekly' | 'monthly' | 'yearly';
export type DayEventLogKind = 'reset' | 'cycle';

export interface DayEventLog {
  id: string;
  event_id: string;
  kind: DayEventLogKind;
  started_date?: string;
  ended_date: string;
  duration_days: number;
  note?: string;
  created_at: string;
}

export interface DayEvent {
  id: string;
  title: string;
  kind: DayKind;
  target_date: string;
  repeat_rule: DayRepeat;
  icon: string;
  color: string;
  pinned: boolean;
  remind_days_before: number;
  reminder_sent_for?: string;
  done: boolean;
  done_at?: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  next_date?: string;
  days_delta: number;
  history_count?: number;
  best_days?: number;
  last_duration_days?: number;
  last_logged_date?: string;
}

export interface DaysPayload {
  today: string;
  events: DayEvent[];
}

export type SubCycle = 'weekly' | 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'once';
export type SubCurrency = 'CNY' | 'USD' | 'HKD' | 'EUR' | 'JPY';
export type SubStatus = 'active' | 'paused' | 'cancelled';
export type SubCategory = 'ai' | 'cloud' | 'media' | 'tools' | 'membership' | 'other';

export interface Subscription {
  id: string;
  name: string;
  amount_cents: number;
  currency: SubCurrency;
  cycle: SubCycle;
  next_date: string;
  effective_date: string;
  days_delta: number;
  remind_days_before: number;
  auto_renew: boolean;
  status: SubStatus;
  category: SubCategory;
  icon?: string;
  manage_url?: string;
  notes?: string;
  reminder_sent_for?: string;
  amount_cny_cents?: number;
  monthly_cny_cents?: number;
  renewal_count?: number;
  total_spent_cny_cents?: number;
  last_paid_date?: string;
  created_at?: string;
  updated_at?: string;
}

export interface SubscriptionLog {
  id: string;
  subscription_id: string;
  paid_date: string;
  amount_cents: number;
  currency: SubCurrency;
  amount_cny_cents: number;
  cycle: SubCycle;
  period_start?: string;
  period_end?: string;
  note?: string;
  created_at: string;
}

export interface SubRenewPayload {
  paid_date?: string;
  amount_cents?: number;
  currency?: SubCurrency;
  cycle?: SubCycle;
  next_date?: string;
  note?: string;
}

export interface SubscriptionsSummary {
  active_count: number;
  due_soon_count: number;
  monthly_cny_cents: number;
  yearly_cny_cents: number;
  due_30d_cny_cents: number;
  due_30d_count: number;
  next_due?: Subscription | null;
}

export type SubFXSource = 'er-api' | 'frankfurter' | 'fallback';

export interface SubscriptionsPayload {
  today: string;
  subscriptions: Subscription[];
  summary: SubscriptionsSummary;
  fx_rates?: Partial<Record<SubCurrency, number>>;
  fx_updated_at?: string;
  fx_source?: SubFXSource;
}

export type SubprojectKind = 'count' | 'timed';

export interface HabitGroup {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface HabitSubproject {
  id: string;
  habit_id?: string;
  name: string;
  kind: SubprojectKind;
  unit: string;
  step: number;
  target: number;
  color: string;
  sort_order?: number;
  today_total: number;
  week_total: number;
  month_total: number;
  year_total: number;
  all_total: number;
  log_count: number;
}

export interface HabitDayDot {
  date: string;
  colors: string[];
}

export interface Habit {
  id: string;
  group_id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  archived: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  subprojects: HabitSubproject[];
  total_days: number;
  total_logs: number;
  done_today: boolean;
  last_logged_at?: string;
  recent_dots: HabitDayDot[];
}

export interface HabitLog {
  id: string;
  habit_id: string;
  habit_name?: string;
  habit_icon?: string;
  habit_color?: string;
  subproject_id: string;
  subproject_name?: string;
  subproject_unit?: string;
  subproject_kind?: SubprojectKind;
  subproject_color?: string;
  date_local: string;
  value: number;
  duration_sec: number;
  note: string;
  photo_path?: string;
  photo_url?: string;
  logged_at: string;
}

export interface HabitTimer {
  subproject_id: string;
  habit_id: string;
  habit_name?: string;
  subproject_name?: string;
  subproject_color?: string;
  started_at: string;
}

export interface HabitsPayload {
  today: string;
  groups: HabitGroup[];
  habits: Habit[];
  active_timers: HabitTimer[];
}

export interface HabitStatsSeriesPoint {
  date: string;
  value: number;
}

export interface HabitSubprojectStat {
  id: string;
  name: string;
  kind: SubprojectKind;
  unit: string;
  color: string;
  total: number;
  count: number;
  days: number;
  avg_per_log: number;
  max_value: number;
  min_value: number;
  share_count: number;
  share_value: number;
  series: HabitStatsSeriesPoint[];
}

export interface HabitStatsPayload {
  habit: Habit;
  range: 'day' | 'week' | 'month' | 'year' | 'all';
  anchor: string;
  start_date: string;
  end_date: string;
  year: number;
  days: number;
  logs: number;
  avg_interval: number;
  subprojects: HabitSubprojectStat[];
  heatmap: Record<string, string[]>;
  week_dates: HabitDayDot[];
}

export type StatsRange = 'day' | 'week' | 'month';

export interface StatsSummary {
  total_open: number;
  total_done: number;
  done_today: number;
  done_in_range: number;
  prev_done_in_range: number;
  completion_rate: number;
  prev_completion_rate: number;
  lists_count: number;
  active_days: number;
}

export interface StatsStatusBreakdown {
  on_time: number;
  carried: number;
  unscheduled: number;
  open: number;
}

export interface StatsDailyPoint {
  date: string;
  done: number;
  total: number;
  rate: number;
}

export interface StatsWeeklyPoint {
  label: string;
  start: string;
  done: number;
  total: number;
  rate: number;
}

export interface StatsCategorySlice {
  id: string;
  name: string;
  count: number;
}

export interface StatsTagSlice {
  id: string;
  name: string;
  color: string;
  count: number;
}

export interface StatsPrioritySlice {
  priority: Priority;
  label: string;
  count: number;
}

export interface StatsHabitWeekPoint {
  date: string;
  weekday: string;
  done: number;
  total: number;
}

export interface StatsPayload {
  today: string;
  range: StatsRange;
  anchor: string;
  start: string;
  end: string;
  summary: StatsSummary;
  status_breakdown: StatsStatusBreakdown;
  daily_trend: StatsDailyPoint[];
  weekly_trend: StatsWeeklyPoint[];
  by_category: StatsCategorySlice[];
  by_tag: StatsTagSlice[];
  by_priority: StatsPrioritySlice[];
  habit_week: StatsHabitWeekPoint[];
}

export interface SidebarCounts {
  today: number;
  inbox: number;
  upcoming: number;
  subscriptions_due?: number;
  categories: Record<string, number>;
  tags: Record<string, number>;
}

export interface BootstrapPayload {
  today: TodayPayload;
  counts: SidebarCounts;
  categories: Category[];
  tags: Tag[];
  habits: HabitsPayload;
  days: DaysPayload;
  subscriptions?: SubscriptionsPayload;
  devices: { devices: Device[] | null };
  settings: Record<string, unknown>;
  account: AccountPayload;
  focus?: FocusSession | null;
}

export interface ApiError {
  error: string;
}

/** One chip the strip shows: a recognised tag the person may delete. */
export interface Chip {
  label: string;
  remove(): void;
}

import type { LanguageMode } from './i18n';

export { runThemeRipple, type ThemeRippleOrigin } from './ripple';
export {
  LANG_COOKIE_NAME,
  LANG_STORAGE_KEY,
  buildLanguageCookie,
  dateLocaleTag,
  htmlLangTag,
  interpolate,
  normalizeLanguageMode,
  resolveLocale,
  type LanguageMode,
  type ResolvedLocale,
} from './i18n';
export { TAG_SWATCHES } from './styles';
