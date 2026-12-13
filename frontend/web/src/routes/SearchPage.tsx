import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { ItemGroups } from '@/components/ItemGroups';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useSearch } from '@/lib/queries';

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const status = params.get('status') ?? '';
  const offset = Number(params.get('offset')) || 0;
  const categories = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const found = useSearch(query.trim(), { category, status, offset: String(offset) });
  const groups = found.data?.groups ?? [];
  const active = Boolean(query.trim() || category || status);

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
      <h1 className="page-title">搜索</h1>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md border bg-card px-2.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-[var(--accent-soft)] md:h-7 md:flex-1">
          <Search className="size-3.5 shrink-0 text-ctl-fg" />
          <Input
            autoFocus={!category && !status}
            aria-label="搜索事项"
            value={query}
            type="search"
            onChange={(e) => change('q', e.target.value)}
            placeholder="搜索标题或备注…"
            className="h-full border-0 bg-transparent px-0 focus:ring-0 md:h-full"
          />
        </div>
        <Select
          value={category || 'all'}
          onValueChange={(v) => change('category', v === 'all' ? '' : v)}
        >
          <SelectTrigger aria-label="筛选分类" className="max-w-[45%] md:max-w-44">
            <SelectValue placeholder="全部分类" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部分类</SelectItem>
            <SelectItem value="none">未分类</SelectItem>
            {(categories.data ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status || 'all'}
          onValueChange={(v) => change('status', v === 'all' ? '' : v)}
        >
          <SelectTrigger aria-label="筛选状态">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="open">未完成</SelectItem>
            <SelectItem value="done">已完成</SelectItem>
            <SelectItem value="cancelled">已取消</SelectItem>
          </SelectContent>
        </Select>
        {active && (
          <Button variant="ghost" size="sm" onClick={() => setParams({}, { replace: true })}>
            清空
          </Button>
        )}
      </div>
      {categories.error && <p role="alert">{categories.error.message}</p>}
      {!active ? (
        <p className="px-1 text-[12.5px] text-ctl-fg">搜索范围包括历史事项。</p>
      ) : found.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : found.error ? (
        <p role="alert">{found.error.message}</p>
      ) : groups.length === 0 ? (
        <Panel className="px-4 py-10 text-center text-[12.5px] text-muted-foreground">
          没有符合条件的事项
        </Panel>
      ) : (
        <ItemGroups groups={groups} query={query.trim()} />
      )}
      {active && (offset > 0 || found.data?.more) && (
        <nav className="flex items-center justify-center gap-2" aria-label="搜索结果翻页">
          <Button variant="secondary" disabled={offset <= 0} onClick={() => page(offset - 100)}>
            <ChevronLeft />
            上一页
          </Button>
          <Button
            variant="secondary"
            disabled={!found.data?.more}
            onClick={() => page(offset + 100)}
          >
            下一页
            <ChevronRight />
          </Button>
        </nav>
      )}
    </div>
  );
}
