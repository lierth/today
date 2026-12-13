import { ChevronRight } from 'lucide-react';
import type { Group } from '@today/shared';
import { useItemDialog } from '@/lib/itemDialog';
import { useItemActions } from '@/lib/queries';
import { ItemRow } from './ItemRow';
import { Panel } from './ui/panel';

export function ItemGroups({
  groups,
  upcoming = false,
  query,
}: {
  groups: Group[];
  upcoming?: boolean;
  query?: string;
}) {
  const { openItem } = useItemDialog();
  const actions = useItemActions();

  return groups.map(({ Label, Items }) => {
    if (!Items?.length) return null;
    const date = Items[0]?.date_local ?? '';
    const key = upcoming ? Label : date;
    const showDate = upcoming && Label !== '今天' && Label !== '明天';
    const list = (
      <Panel className="overflow-hidden">
        {Items.map((item) => (
          <ItemRow
            key={item.id}
            {...actions(item, () => openItem(item.id))}
            query={query}
            trailing={showDate ? item.date_local.slice(5) : undefined}
          />
        ))}
      </Panel>
    );
    if (upcoming && Label.startsWith('已完成')) {
      return (
        <details key={key} className="group">
          <summary className="section-title mb-1.5 flex min-h-7 cursor-pointer list-none items-center gap-1 px-1 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 group-open:rotate-90" />
            {Label} · {Items.length}
          </summary>
          {list}
        </details>
      );
    }
    return (
      <section key={key} className="flex flex-col gap-1.5">
        <h2 className="section-title sticky top-0 z-10 bg-background px-1 py-1">
          {!upcoming && date ? date.slice(0, 4) + '年' : ''}
          {Label}
        </h2>
        {list}
      </section>
    );
  });
}
