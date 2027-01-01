import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Check, Folder, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, formatUserError } from '@/lib/api';
import { useRefreshLists } from '@/lib/queries';
import { useConfirm } from '@/components/Confirm';
import { useI18n } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { CardListSkeleton } from '@/components/ui/skeleton';

export default function CategoriesPage() {
  const { t } = useI18n();
  const query = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const client = useQueryClient();
  const refresh = useRefreshLists();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(job: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await job();
      await client.invalidateQueries({ queryKey: ['categories'] });
      await refresh();
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <PageHeader title={t('nav.categories')} bordered={false} />
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.saveCategory('', name.trim());
            setName('');
          });
        }}
      >
        <Input
          aria-label={t('category.newAria')}
          placeholder={t('category.newPlaceholder')}
          value={name}
          maxLength={30}
          onChange={(e) => setName(e.target.value)}
        />
        <Button disabled={busy || !name.trim()}>
          <Plus className="size-4" />
          {t('common.add')}
        </Button>
      </form>
      {(error || query.error) && (
        <InlineAlert>{error || formatUserError(query.error)}</InlineAlert>
      )}
      {query.isPending && !query.data ? (
        <Panel className="overflow-hidden">
          <CardListSkeleton rows={4} />
        </Panel>
      ) : !query.data && query.error ? null : (query.data ?? []).length === 0 ? (
        <EmptyState
          icon={<Folder className="size-6" />}
          title={t('category.emptyTitle')}
          compact
        />
      ) : (
        <Panel className="overflow-hidden">
          {(query.data ?? []).map((category) => (
            <div
              key={category.id}
              className="flex min-h-12 items-center gap-2 border-t border-[var(--line-2)] pl-3.5 pr-3 first:border-t-0"
            >
              {editing === category.id ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-2 py-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    void run(async () => {
                      await api.saveCategory(category.id, String(form.get('name')).trim());
                      setEditing('');
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) {
                      setEditing('');
                      setError('');
                    }
                  }}
                >
                  <Input
                    name="name"
                    aria-label={t('category.itemAria', { name: category.name })}
                    defaultValue={category.name}
                    maxLength={30}
                    required
                    autoFocus
                  />
                  <Button size="icon-sm" aria-label={t('category.saveAria')} disabled={busy}>
                    <Check />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('category.cancelRenameAria')}
                    disabled={busy}
                    onClick={() => {
                      setEditing('');
                      setError('');
                    }}
                  >
                    <X />
                  </Button>
                </form>
              ) : (
                <>
                  <Link
                    to={`/search?category=${encodeURIComponent(category.id)}`}
                    className="flex min-h-12 min-w-0 flex-1 items-center rounded-sm py-2 font-medium wrap-anywhere hover:text-primary focus-visible:-outline-offset-2"
                    aria-label={t('category.viewItemsAria', { name: category.name })}
                  >
                    {category.name}
                  </Link>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('category.renameAria', { name: category.name })}
                    disabled={busy}
                    onClick={() => {
                      setEditing(category.id);
                      setError('');
                    }}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    variant="destructiveOutline"
                    size="icon-sm"
                    aria-label={t('category.deleteAria', { name: category.name })}
                    disabled={busy}
                    onClick={() =>
                      void confirm(
                        t('category.deleteTitle', { name: category.name }),
                        t('category.deleteDesc'),
                      ).then((ok) => {
                        if (ok) void run(() => api.deleteCategory(category.id));
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </>
              )}
            </div>
          ))}
        </Panel>
      )}
    </div>
  );
}
