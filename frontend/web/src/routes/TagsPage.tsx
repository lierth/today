import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Tag as TagIcon, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { TAG_SWATCHES } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys, useRefreshLists, useTags } from '@/lib/queries';
import { useConfirm } from '@/components/Confirm';
import { useI18n } from '@/lib/i18n';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export default function TagsPage() {
  const { t } = useI18n();
  const tags = useTags();
  const client = useQueryClient();
  const refresh = useRefreshLists();
  const confirm = useConfirm();

  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(TAG_SWATCHES[0]!);
  const [editingId, setEditingId] = useState('');
  const [editingName, setEditingName] = useState('');
  const [editingColor, setEditingColor] = useState<string>(TAG_SWATCHES[0]!);
  const [busy, setBusy] = useState(false);

  const list = tags.data ?? [];

  const run = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await job();
      await client.invalidateQueries({ queryKey: keys.tags });
      await refresh();
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('nav.tags')}
        icon={<TagIcon className="size-5" />}
        actions={
          <span className="font-mono text-[13px] tabular-nums text-[var(--fg-2)]">
            {t('common.countSuffix', { count: list.length })}
          </span>
        }
      />

      <Panel className="p-3">
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = name.trim();
            if (!trimmed) return;
            void run(async () => {
              await api.createTag(trimmed, color);
              setName('');
              toast.success(t('tags.created'));
            });
          }}
        >
          <div className="flex items-center gap-2">
            <Input
              aria-label={t('meta.newTagNameAria')}
              placeholder={t('tags.newPlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 min-w-0 flex-1"
            />
            <Button type="submit" size="sm" disabled={!name.trim() || busy} className="h-9 shrink-0">
              <Plus className="size-4" />
              {t('common.create')}
            </Button>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="shrink-0 text-[12px] text-[var(--muted)]">{t('common.color')}</span>
            <div
              className="flex items-center gap-3"
              role="radiogroup"
              aria-label={t('meta.tagColorGroupAria')}
            >
              {TAG_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={t('tags.colorAria', { color: c })}
                  onClick={() => setColor(c)}
                  className={cn(
                    'relative size-6 rounded-full border-2 transition-[transform,border-color,box-shadow] duration-[220ms] ease-[var(--ease-out)] after:absolute after:-inset-1.5 after:content-[""] hover:scale-[1.16]',
                    color === c
                      ? 'scale-[1.12] border-[var(--ink)] shadow-[0_0_0_2px_var(--surface)]'
                      : 'border-transparent',
                  )}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>
        </form>
      </Panel>

      {tags.isPending && !tags.data ? (
        <Panel
          className="divide-y divide-[var(--line-2)] overflow-hidden"
          role="status"
          aria-label={t('tags.loadingAria')}
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-3 rounded-full" />
                <Skeleton className={cn('h-3.5', i % 2 === 0 ? 'w-20' : 'w-28')} />
              </div>
              <div className="flex items-center gap-1.5">
                <Skeleton className="size-7 rounded-[6px]" />
                <Skeleton className="size-7 rounded-[6px]" />
              </div>
            </div>
          ))}
        </Panel>
      ) : list.length === 0 ? (
        <EmptyState icon={<TagIcon className="size-6" />} title={t('tags.emptyTitle')} compact />
      ) : (
        <Panel className="divide-y divide-[var(--line-2)] overflow-hidden">
          {list.map((tag) => {
            const editing = editingId === tag.id;
            return (
              <div
                key={tag.id}
                className={cn(
                  'px-3.5',
                  editing
                    ? 'flex flex-col gap-2 py-2.5'
                    : 'flex min-h-12 items-center gap-2.5 py-2',
                )}
              >
                {editing ? (
                  <>
                    <div className="flex w-full items-center gap-2">
                      <Input
                        aria-label={t('tags.editNameAria')}
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        className="h-8 min-w-0 flex-1"
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="shrink-0"
                        aria-label={t('common.save')}
                        disabled={!editingName.trim() || busy}
                        onClick={() =>
                          void run(async () => {
                            await api.updateTag(tag.id, {
                              name: editingName.trim(),
                              color: editingColor,
                            });
                            setEditingId('');
                          })
                        }
                      >
                        <Check className="size-4" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="shrink-0"
                        aria-label={t('tags.cancelEditAria')}
                        onClick={() => setEditingId('')}
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="shrink-0 text-[12px] text-[var(--muted)]">
                        {t('common.color')}
                      </span>
                      <div
                        className="flex items-center gap-3"
                        role="radiogroup"
                        aria-label={t('meta.tagColorGroupAria')}
                      >
                        {TAG_SWATCHES.map((c) => (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={editingColor === c}
                            aria-label={t('meta.colorAria', { color: c })}
                            onClick={() => setEditingColor(c)}
                            className={cn(
                              'relative size-5 rounded-full border-2 transition-[transform,border-color,box-shadow] duration-[200ms] ease-[var(--ease-out)] after:absolute after:-inset-1.5 after:content-[""] hover:scale-[1.16]',
                              editingColor === c
                                ? 'scale-[1.12] border-[var(--ink)] shadow-[0_0_0_2px_var(--surface)]'
                                : 'border-transparent',
                            )}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <span
                      className="size-3 shrink-0 rounded-full"
                      style={{ backgroundColor: tag.color || 'var(--muted)' }}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-[var(--fg)]">
                      {tag.name}
                    </span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('tags.editAria', { name: tag.name })}
                      onClick={() => {
                        setEditingId(tag.id);
                        setEditingName(tag.name);
                        setEditingColor(tag.color || TAG_SWATCHES[0]!);
                      }}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="hover:text-[var(--error)]"
                      aria-label={t('tags.deleteAria', { name: tag.name })}
                      onClick={() =>
                        void run(async () => {
                          const ok = await confirm(
                            t('tags.deleteTitle', { name: tag.name }),
                            t('tags.deleteDesc'),
                            true,
                          );
                          if (!ok) return;
                          await api.deleteTag(tag.id);
                          toast.success(t('tags.deleted'));
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </>
                )}
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}
