import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useRefreshLists } from '@/lib/queries';
import { useConfirm } from '@/components/Confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function CategoriesPage() {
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
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <h1 className="page-title">分类</h1>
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
          aria-label="新分类名称"
          placeholder="新分类"
          value={name}
          maxLength={30}
          onChange={(e) => setName(e.target.value)}
        />
        <Button disabled={busy || !name.trim()}>
          <Plus className="size-4" />
          添加
        </Button>
      </form>
      {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
      <div className="overflow-hidden rounded-xl border bg-[var(--card)]">
        {query.isPending ? (
          <p className="p-4 text-[var(--muted)]">读取中…</p>
        ) : !query.data && query.error ? null : (query.data ?? []).length === 0 ? (
          <p className="p-8 text-center text-[var(--muted)]">还没有分类</p>
        ) : (
          (query.data ?? []).map((category) => (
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
                    aria-label={`分类 ${category.name}`}
                    defaultValue={category.name}
                    maxLength={30}
                    required
                    autoFocus
                  />
                  <Button size="icon-sm" aria-label="保存分类" disabled={busy}>
                    <Check />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="取消重命名"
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
                    aria-label={`查看分类 ${category.name} 的事项`}
                  >
                    {category.name}
                  </Link>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`重命名分类 ${category.name}`}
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
                    variant="destructive"
                    size="icon-sm"
                    aria-label={`删除分类 ${category.name}`}
                    disabled={busy}
                    onClick={() =>
                      void confirm(
                        `删除“${category.name}”？`,
                        '分类中的事项会保留，并变为未分类。',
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
          ))
        )}
      </div>
    </div>
  );
}
