import type { Item } from '@today/shared';
import { translate } from './i18n';

// The server's calendar day and clock already include the configured timezone.
export function itemClock(item: Item) {
  return item.all_day ? '' : (item.starts_at?.slice(11, 16) ?? '');
}

export function isoDate(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(key: string, days: number): string {
  const day = new Date(`${key}T12:00:00`);
  if (Number.isNaN(day.getTime())) {
    const now = new Date();
    now.setDate(now.getDate() + days);
    return isoDate(now);
  }
  day.setDate(day.getDate() + days);
  return isoDate(day);
}

export function tomorrow(key: string) {
  return addDays(key, 1);
}

export function nextWeek(key: string) {
  return addDays(key, 7);
}

export interface QuickDatePreset {
  id: 'today' | 'tomorrow' | 'nextWeek' | 'none';
  label: string;
  date: string;
}

export function getQuickDatePresets(baseTodayKey?: string): QuickDatePreset[] {
  const todayKey = baseTodayKey || isoDate(new Date());
  return [
    { id: 'today', label: translate('common.today'), date: todayKey },
    { id: 'tomorrow', label: translate('common.tomorrow'), date: tomorrow(todayKey) },
    { id: 'nextWeek', label: translate('common.nextWeek'), date: nextWeek(todayKey) },
    { id: 'none', label: translate('common.noDate'), date: '' },
  ];
}
