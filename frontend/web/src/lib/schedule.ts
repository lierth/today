import type { Item } from '@today/shared';

// The server's calendar day and clock already include the configured timezone.
export function itemClock(item: Item) {
  return item.all_day ? '' : (item.starts_at?.slice(11, 16) ?? '');
}

export function isoDate(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function tomorrow(key: string) {
  const day = new Date(key + 'T12:00:00');
  day.setDate(day.getDate() + 1);
  return isoDate(day);
}
