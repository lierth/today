import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Item, Subtask } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useRefreshLists } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Input } from './ui/input';

export function SubtasksPanel({
  item,
  onUpdated,
}: {
  item: Item;
  onUpdated?: (next: Subtask[]) => void;
}) {
  const { t } = useI18n();
  const refresh = useRefreshLists();
  const [subtasks, setSubtasks] = useState<Subtask[]>(item.subtasks ?? []);
  const [draft, setDraft] = useState('');
  const [busyId, setBusyId] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [editingTitle, setEditingTitle] = useState('');

  const sync = async (next: Subtask[]) => {
    setSubtasks(next);
    onUpdated?.(next);
    await refresh();
  };

  const add = async () => {
    const title = draft.trim();
    if (!title || adding) return;
    setAdding(true);
    try {
      const created = await api.createSubtask(item.id, title);
      setDraft('');
      await sync([...subtasks, created]);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setAdding(false);
    }
  };

  const toggle = async (st: Subtask) => {
    setBusyId(st.id);
    try {
      const updated = await api.updateSubtask(item.id, st.id, { done: !st.done });
      await sync(subtasks.map((s) => (s.id === st.id ? updated : s)));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  };

  const commitTitle = async (st: Subtask) => {
    const nextTitle = editingTitle.trim();
    setEditingId('');
    if (!nextTitle || nextTitle === st.title) return;
    setBusyId(st.id);
    try {
      const updated = await api.updateSubtask(item.id, st.id, { title: nextTitle });
      await sync(subtasks.map((s) => (s.id === st.id ? updated : s)));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  };

  const remove = async (st: Subtask) => {
    setBusyId(st.id);
    try {
      await api.deleteSubtask(item.id, st.id);
      await sync(subtasks.filter((s) => s.id !== st.id));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusyId('');
    }
  };

  const doneCount = subtasks.filter((s) => s.done).length;

  return (
    <div className="space-y-2 rounded-[8px] border border-[var(--line)] bg-[var(--card-2)] p-3">
      <div className="flex items-center justify-between">
        <span className="section-title">{t('subtasks.heading')}</span>
        {subtasks.length > 0 && (
          <span className="tabular-nums text-[11px] font-medium text-[var(--muted)]">
            {doneCount}/{subtasks.length}
          </span>
        )}
      </div>

      {subtasks.length > 0 && (
        <ul className="divide-y divide-[var(--line-2)] overflow-clip rounded-[6px] border border-[var(--line)] bg-[var(--surface)]">
          {subtasks.map((st) => (
            <li
              key={st.id}
              className="subtask-row flex items-center gap-2 px-2.5 py-1.5 transition-colors duration-[var(--dur-fast)] hover:bg-[var(--card-2)]"
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={st.done}
                aria-label={
                  st.done
                    ? t('subtasks.toggleUndoAria', { title: st.title })
                    : t('subtasks.toggleDoneAria', { title: st.title })
                }
                disabled={busyId === st.id}
                onClick={() => void toggle(st)}
                className={cn(
                  'tick-chamfer grid size-4 shrink-0 place-items-center border transition-[color,background-color,border-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-90',
                  st.done
                    ? 'tick-pop border-[var(--ink)] bg-[var(--ink)] text-[var(--ink-fg)]'
                    : 'border-[var(--line-strong)] bg-transparent',
                )}
              >
                {st.done && <Check className="tick-check-draw size-2.5 stroke-[3]" />}
              </button>

              {editingId === st.id ? (
                <Input
                  value={editingTitle}
                  autoFocus
                  aria-label={t('subtasks.editAria')}
                  className="h-7 flex-1 text-[12.5px]"
                  onChange={(e) => setEditingTitle(e.target.value)}
                  onBlur={() => void commitTitle(st)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitTitle(st);
                    } else if (e.key === 'Escape') {
                      setEditingId('');
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(st.id);
                    setEditingTitle(st.title);
                  }}
                  className={cn(
                    'min-w-0 flex-1 truncate text-left text-[12.5px]',
                    st.done ? 'text-[var(--muted)] line-through' : 'text-[var(--fg)]',
                  )}
                >
                  {st.title}
                </button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6 text-[var(--muted)] hover:text-[var(--error)]"
                aria-label={t('subtasks.deleteAria', { title: st.title })}
                disabled={busyId === st.id}
                onClick={() => void remove(st)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-1.5">
        <Input
          aria-label={t('subtasks.addAria')}
          placeholder={t('subtasks.addPlaceholder')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="h-8 flex-1 text-[12.5px]"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void add();
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!draft.trim() || adding}
          onClick={() => void add()}
        >
          <Plus className="size-3.5" />
          {t('common.add')}
        </Button>
      </div>
    </div>
  );
}
