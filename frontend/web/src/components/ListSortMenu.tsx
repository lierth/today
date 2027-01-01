import { useCallback, useState } from 'react';
import { ArrowUpDown, Check } from 'lucide-react';
import type { Item } from '@today/shared';
import { effectivePriority } from '@/lib/priority';
import { itemClock } from '@/lib/schedule';
import { dateLocaleTag } from '@today/shared';
import { getCurrentLocale, translate, useI18n } from '@/lib/i18n';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { cn } from '@/lib/utils';

export type ListSortKey = 'manual' | 'time' | 'priority' | 'category' | 'title';

export const LIST_SORT_OPTIONS: Array<{ key: ListSortKey; label: string }> = [
  { key: 'manual', get label() { return translate('sort.manual'); } },
  { key: 'time', get label() { return translate('sort.time'); } },
  { key: 'priority', get label() { return translate('sort.priority'); } },
  { key: 'category', get label() { return translate('sort.category'); } },
  { key: 'title', get label() { return translate('sort.title'); } },
];

const VALID_KEYS = new Set<ListSortKey>(LIST_SORT_OPTIONS.map((o) => o.key));

function readStoredSort(storageKey: string): ListSortKey {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw && VALID_KEYS.has(raw as ListSortKey)) return raw as ListSortKey;
  } catch {
    // Ignore storage access errors (private browsing / tests).
  }
  return 'manual';
}

export function useListSort(storageKey: string): [ListSortKey, (next: ListSortKey) => void] {
  const [sortKey, setSortKeyState] = useState<ListSortKey>(() => readStoredSort(storageKey));

  const setSortKey = useCallback(
    (next: ListSortKey) => {
      setSortKeyState(next);
      try {
        window.localStorage.setItem(storageKey, next);
      } catch {
        // Ignore storage quota/access errors.
      }
    },
    [storageKey],
  );

  return [sortKey, setSortKey];
}

export function sortItems(
  items: Item[],
  sortKey: ListSortKey,
  categoryNameById?: Map<string, string>,
): Item[] {
  if (sortKey === 'manual' || items.length <= 1) return items;

  const copy = [...items];
  if (sortKey === 'time') {
    copy.sort((a, b) => {
      const ca = itemClock(a);
      const cb = itemClock(b);
      if (ca && cb) return ca.localeCompare(cb);
      if (ca) return -1;
      if (cb) return 1;
      return 0;
    });
    return copy;
  }

  if (sortKey === 'priority') {
    copy.sort((a, b) => {
      const diff = effectivePriority(b) - effectivePriority(a);
      if (diff !== 0) return diff;
      const ca = itemClock(a);
      const cb = itemClock(b);
      if (ca && cb) return ca.localeCompare(cb);
      if (ca) return -1;
      if (cb) return 1;
      return 0;
    });
    return copy;
  }

  if (sortKey === 'category') {
    copy.sort((a, b) => {
      const na = (a.category_id && categoryNameById?.get(a.category_id)) || '';
      const nb = (b.category_id && categoryNameById?.get(b.category_id)) || '';
      if (na && nb) {
        const cmp = na.localeCompare(nb, dateLocaleTag(getCurrentLocale()));
        if (cmp !== 0) return cmp;
      } else if (na) {
        return -1;
      } else if (nb) {
        return 1;
      }
      return a.title.localeCompare(b.title, dateLocaleTag(getCurrentLocale()));
    });
    return copy;
  }

  // title
  copy.sort((a, b) => a.title.localeCompare(b.title, dateLocaleTag(getCurrentLocale())));
  return copy;
}

export function ListSortMenu({
  value,
  onChange,
  className,
}: {
  value: ListSortKey;
  onChange: (next: ListSortKey) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const active = LIST_SORT_OPTIONS.find((o) => o.key === value) ?? LIST_SORT_OPTIONS[0]!;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={value === 'manual' ? 'outline' : 'secondary'}
          aria-label={t('sort.aria', { label: active.label })}
          className={cn(
            'shrink-0',
            value !== 'manual' && 'border-[var(--accent-line)] text-[var(--accent)]',
            className,
          )}
        >
          <ArrowUpDown className="size-3.5" />
          <span>{value === 'manual' ? t('sort.label') : active.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[136px]">
        {LIST_SORT_OPTIONS.map((opt) => (
          <DropdownMenuItem
            key={opt.key}
            onSelect={() => onChange(opt.key)}
            className={cn(opt.key === value && 'font-semibold text-[var(--accent)]')}
          >
            <span className="flex-1">{opt.label}</span>
            {opt.key === value && <Check className="size-3.5 text-[var(--accent)]" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
