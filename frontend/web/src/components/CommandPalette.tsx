import { useCallback, useEffect, useState } from 'react';
import { useItemDialog } from '@/lib/itemDialog';
import { useModalHistory } from '@/lib/useModalHistory';
import { useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  CalendarDays,
  CreditCard,
  Flame,
  FolderKanban,
  History,
  Inbox,
  LayoutGrid,
  Search,
  Settings,
  Sparkles,
  Sun,
  Tag,
} from 'lucide-react';
import { useDays, useHabits, useSearch } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import { itemClock } from '@/lib/schedule';
import { Skeleton } from '@/components/ui/skeleton';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';

export function CommandPalette({
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const { t } = useI18n();
  const [innerOpen, setInnerOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : innerOpen;
  const setOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const value = typeof next === 'function' ? next(open) : next;
      if (!isControlled) setInnerOpen(value);
      controlledOnOpenChange?.(value);
    },
    [controlledOnOpenChange, isControlled, open],
  );
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const { itemId, adding, openItem } = useItemDialog();
  const trimmed = query.trim();
  const found = useSearch(open ? trimmed : '');
  const habitsQuery = useHabits(false, open && Boolean(trimmed));
  const daysQuery = useDays(open && Boolean(trimmed));
  const closePalette = useCallback(() => setOpen(false), [setOpen]);
  const { dismiss: dismissPalette } = useModalHistory(open, closePalette, 'command-palette');

  useEffect(() => {
    if (isControlled) return;
    const onKey = (e: KeyboardEvent) => {
      if (itemId || adding || e.isComposing) return;
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName));
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onOpenEvent = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('today:open-command', onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('today:open-command', onOpenEvent);
    };
  }, [isControlled, itemId, adding, setOpen]);

  const go = (path: string) => {
    setOpen(false);
    setQuery('');
    navigate(path);
  };

  const groups = found.data?.groups ?? [];
  const lowerQ = trimmed.toLowerCase();
  const matchedHabits = lowerQ
    ? (habitsQuery.data?.habits ?? []).filter(
        (h) =>
          h.name.toLowerCase().includes(lowerQ) ||
          (h.description ?? '').toLowerCase().includes(lowerQ),
      )
    : [];
  const matchedDays = lowerQ
    ? (daysQuery.data?.events ?? []).filter(
        (d) =>
          d.title.toLowerCase().includes(lowerQ) || (d.notes ?? '').toLowerCase().includes(lowerQ),
      )
    : [];

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else dismissPalette();
      }}
      title={t('palette.title')}
      description={t('palette.desc')}
      shouldFilter={false}
    >
      <CommandInput value={query} onValueChange={setQuery} placeholder={t('palette.placeholder')} />
      <CommandList>
        {found.isFetching && query.trim() && groups.length === 0 ? (
          <div className="space-y-1.5 p-2" role="status" aria-label={t('palette.searchingAria')}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-2.5 rounded-[6px] px-2 py-2">
                <Skeleton className="size-3.5 shrink-0 rounded-full" />
                <Skeleton className={`h-3.5 flex-1 ${i === 1 ? 'max-w-[55%]' : 'max-w-[75%]'}`} />
                <Skeleton className="h-3 w-12 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        ) : (
          <CommandEmpty>
            {query.trim() ? t('palette.empty') : t('palette.idleHint')}
          </CommandEmpty>
        )}

        {groups.map(({ Label, Items }) => {
          if (!Items?.length) return null;
          return (
            <CommandGroup key={Label} heading={Label}>
              {Items.map((item) => (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  onSelect={() => {
                    setOpen(false);
                    setQuery('');
                    openItem(item.id);
                  }}
                >
                  <Search className="size-3.5 text-[var(--muted)]" />
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                    {itemClock(item) || item.date_local}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          );
        })}

        {matchedHabits.length > 0 && (
          <CommandGroup heading={t('nav.habits')}>
            {matchedHabits.map((h) => (
              <CommandItem key={`habit-${h.id}`} value={`habit-${h.id}`} onSelect={() => go('/habits')}>
                <Flame className="size-3.5 text-[var(--accent)]" />
                <span className="min-w-0 flex-1 truncate">{h.name}</span>
                <span className="text-[11px] text-[var(--muted)]">
                  {h.done_today ? t('palette.habitDoneToday') : t('palette.habitPending')}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {matchedDays.length > 0 && (
          <CommandGroup heading={t('nav.days')}>
            {matchedDays.map((d) => (
              <CommandItem key={`day-${d.id}`} value={`day-${d.id}`} onSelect={() => go('/days')}>
                <Sparkles className="size-3.5 text-[var(--accent)]" />
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                  {d.next_date || d.target_date}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {!query.trim() && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('palette.goToView')}>
              <CommandItem value="nav-today" onSelect={() => go('/')}>
                <Sun className="size-4" />
                {t('nav.today')}
              </CommandItem>
              <CommandItem value="nav-plan" onSelect={() => go('/plan')}>
                <CalendarDays className="size-4" />
                {t('nav.plan')}
              </CommandItem>
              <CommandItem value="nav-calendar" onSelect={() => go('/plan?view=calendar')}>
                <CalendarDays className="size-4" />
                {t('nav.calendar')}
              </CommandItem>
              <CommandItem value="nav-upcoming" onSelect={() => go('/plan?view=upcoming')}>
                <CalendarClock className="size-4" />
                {t('nav.upcoming')}
              </CommandItem>
              <CommandItem value="nav-matrix" onSelect={() => go('/plan?view=matrix')}>
                <LayoutGrid className="size-4" />
                {t('nav.matrix')}
              </CommandItem>
              <CommandItem value="nav-inbox" onSelect={() => go('/inbox')}>
                <Inbox className="size-4" />
                {t('nav.inbox')}
              </CommandItem>
              <CommandItem value="nav-habits" onSelect={() => go('/habits')}>
                <Flame className="size-4" />
                {t('nav.habits')}
              </CommandItem>
              <CommandItem value="nav-history" onSelect={() => go('/habits?tab=review')}>
                <History className="size-4" />
                {t('habits.viewReview')}
              </CommandItem>
              <CommandItem value="nav-days" onSelect={() => go('/days')}>
                <Sparkles className="size-4" />
                {t('nav.days')}
              </CommandItem>
              <CommandItem value="nav-subscriptions" onSelect={() => go('/days?tab=subscriptions')}>
                <CreditCard className="size-4" />
                {t('nav.subscriptions')}
              </CommandItem>
              <CommandItem value="nav-categories" onSelect={() => go('/categories')}>
                <FolderKanban className="size-4" />
                {t('nav.categories')}
              </CommandItem>
              <CommandItem value="nav-tags" onSelect={() => go('/tags')}>
                <Tag className="size-4" />
                {t('nav.tags')}
              </CommandItem>
              <CommandItem value="nav-settings" onSelect={() => go('/settings')}>
                <Settings className="size-4" />
                {t('nav.settings')}
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}
