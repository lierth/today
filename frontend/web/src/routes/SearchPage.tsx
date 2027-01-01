import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Flame, Search, Sparkles } from 'lucide-react';
import { ItemGroups } from '@/components/ItemGroups';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton, TaskListSkeleton } from '@/components/ui/skeleton';
import { api, formatUserError } from '@/lib/api';
import { useDays, useHabits, useSearch, useTags } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';

export default function SearchPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const trimmed = query.trim();
  const category = params.get('category') ?? '';
  const tag = params.get('tag') ?? '';
  const status = params.get('status') ?? '';
  const offset = Number(params.get('offset')) || 0;
  const categories = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const tags = useTags();
  const found = useSearch(trimmed, {
    category,
    tag,
    status,
    offset: offset > 0 ? String(offset) : '',
  });
  const canSearchModules = Boolean(trimmed && !category && !tag && !status);
  const habitsQuery = useHabits(false, canSearchModules);
  const daysQuery = useDays(canSearchModules);
  const lowerQ = trimmed.toLowerCase();
  const matchedHabits = canSearchModules
    ? (habitsQuery.data?.habits ?? []).filter(
        (h) =>
          h.name.toLowerCase().includes(lowerQ) ||
          (h.description ?? '').toLowerCase().includes(lowerQ),
      )
    : [];
  const matchedDays = canSearchModules
    ? (daysQuery.data?.events ?? []).filter(
        (d) =>
          d.title.toLowerCase().includes(lowerQ) || (d.notes ?? '').toLowerCase().includes(lowerQ),
      )
    : [];
  const groups = found.data?.groups ?? [];
  const active = Boolean(trimmed || category || tag || status);

  function change(field: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete('offset');
    if (value) next.set(field, value);
    else next.delete(field);
    setParams(next, { replace: true });
  }

  function page(next: number) {
    change('offset', next > 0 ? String(next) : '');
    window.scrollTo(0, 0);
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.search')} bordered={false} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-9 w-full min-w-0 items-center gap-2 rounded-[var(--radius-control)] border bg-card px-2.5 focus-within:border-[var(--accent)] md:h-8 md:flex-1">
          <Search className="size-3.5 shrink-0 text-ctl-fg" />
          <Input
            autoFocus={!category && !tag && !status}
            aria-label={t('search.inputAria')}
            value={query}
            type="search"
            onChange={(e) => change('q', e.target.value)}
            placeholder={t('search.inputPlaceholder')}
            className="h-full border-0 bg-transparent px-0 md:h-full"
          />
        </div>
        <Select
          value={category || 'all'}
          onValueChange={(v) => change('category', v === 'all' ? '' : v)}
        >
          <SelectTrigger aria-label={t('search.catAria')} className="h-8 max-w-[45%] md:max-w-40">
            <SelectValue placeholder={t('search.catAll')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('search.catAll')}</SelectItem>
            <SelectItem value="none">{t('common.uncategorized')}</SelectItem>
            {(categories.data ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={tag || 'all'} onValueChange={(v) => change('tag', v === 'all' ? '' : v)}>
          <SelectTrigger aria-label={t('search.tagAria')} className="h-8 max-w-[45%] md:max-w-40">
            <SelectValue placeholder={t('search.tagAll')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('search.tagAll')}</SelectItem>
            {(tags.data ?? []).map((t) => (
              <SelectItem key={t.id} value={t.id}>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: t.color || 'var(--muted)' }}
                  />
                  {t.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status || 'all'}
          onValueChange={(v) => change('status', v === 'all' ? '' : v)}
        >
          <SelectTrigger aria-label={t('search.statusAria')} className="h-8">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('search.statusAll')}</SelectItem>
            <SelectItem value="open">{t('search.statusOpen')}</SelectItem>
            <SelectItem value="done">{t('search.statusDone')}</SelectItem>
            <SelectItem value="cancelled">{t('search.statusCancelled')}</SelectItem>
          </SelectContent>
        </Select>
        {active && (
          <Button variant="ghost" size="sm" onClick={() => setParams({}, { replace: true })}>
            {t('common.clear')}
          </Button>
        )}
      </div>
      {categories.error && <InlineAlert>{formatUserError(categories.error)}</InlineAlert>}
      {!active ? (
        <EmptyState
          icon={<Search className="size-5" />}
          title={t('search.emptyPrompt')}
          compact
        />
      ) : found.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-4 w-24 rounded-full" />
          <TaskListSkeleton rows={4} />
        </div>
      ) : found.error ? (
        <InlineAlert>{formatUserError(found.error)}</InlineAlert>
      ) : groups.length === 0 && matchedHabits.length === 0 && matchedDays.length === 0 ? (
        <EmptyState
          icon={<Search className="size-5" />}
          title={t('search.noResults')}
          compact
        />
      ) : (
        <div
          key={`${trimmed}-${category}-${tag}-${status}-${offset}`}
          className="panel-stage space-y-4"
        >
          {matchedHabits.length > 0 && (
            <section className="space-y-1.5">
              <h2 className="section-title flex items-center gap-1.5 px-1">
                <Flame className="size-3.5 text-[var(--accent)]" />
                {t('nav.habits')}
              </h2>
              <Panel className="divide-y divide-[var(--line-2)]">
                {matchedHabits.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => navigate('/habits')}
                    className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-[var(--card-2)] active:bg-[var(--surface-2)]"
                  >
                    <span className="truncate text-[13.5px] font-medium text-[var(--fg)]">
                      {h.name}
                    </span>
                    <span className="shrink-0 text-[12px] text-[var(--muted)]">
                      {h.done_today ? t('palette.habitDoneToday') : t('palette.habitPending')}
                    </span>
                  </button>
                ))}
              </Panel>
            </section>
          )}
          {matchedDays.length > 0 && (
            <section className="space-y-1.5">
              <h2 className="section-title flex items-center gap-1.5 px-1">
                <Sparkles className="size-3.5 text-[var(--accent)]" />
                {t('nav.days')}
              </h2>
              <Panel className="divide-y divide-[var(--line-2)]">
                {matchedDays.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => navigate('/days')}
                    className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-[var(--card-2)] active:bg-[var(--surface-2)]"
                  >
                    <span className="truncate text-[13.5px] font-medium text-[var(--fg)]">
                      {d.title}
                    </span>
                    <span className="shrink-0 font-mono text-[12px] tabular-nums text-[var(--muted)]">
                      {d.next_date || d.target_date}
                    </span>
                  </button>
                ))}
              </Panel>
            </section>
          )}
          {groups.length > 0 && <ItemGroups groups={groups} query={trimmed} />}
        </div>
      )}
      {active && (offset > 0 || found.data?.more) && (
        <nav className="flex items-center justify-center gap-2" aria-label={t('search.paginationAria')}>
          <Button variant="secondary" disabled={offset <= 0} onClick={() => page(offset - 100)}>
            <ChevronLeft />
            {t('common.prevPage')}
          </Button>
          <Button
            variant="secondary"
            disabled={!found.data?.more}
            onClick={() => page(offset + 100)}
          >
            {t('common.nextPage')}
            <ChevronRight />
          </Button>
        </nav>
      )}
    </div>
  );
}
