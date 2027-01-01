import { Flag, FolderKanban, Sun, Sunrise, Trash2, X } from 'lucide-react';
import type { Priority } from '@today/shared';
import { PRIORITY_OPTIONS_DESC } from '@/lib/priority';
import { useCategories } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

export interface BulkActionBarProps {
  selectedIds: string[];
  totalCount: number;
  busy?: boolean;
  onToggleAll: () => void;
  onCancel: () => void;
  onMoveToday?: () => void;
  onMoveTomorrow: () => void;
  onSetPriority: (priority: Priority) => void;
  onMoveCategory: (categoryId: string) => void;
  onDelete: () => void;
}

/**
 * Shared compact bulk-action toolbar for Today, Inbox, and Upcoming multi-select mode.
 */
export function BulkActionBar({
  selectedIds,
  totalCount,
  busy,
  onToggleAll,
  onCancel,
  onMoveToday,
  onMoveTomorrow,
  onSetPriority,
  onMoveCategory,
  onDelete,
}: BulkActionBarProps) {
  const { t } = useI18n();
  const categories = useCategories();
  const catList = categories.data ?? [];
  const disabled = selectedIds.length === 0 || busy;

  return (
    <div
      role="region"
      aria-label={t('bulk.regionAria')}
      className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <Button type="button" size="xs" variant="outline" onClick={onToggleAll}>
          {totalCount > 0 && selectedIds.length === totalCount
            ? t('common.deselectAll')
            : t('common.selectAll')}
        </Button>
        <span className="text-[12px] tabular-nums text-[var(--muted)]">
          {t('bulk.selectedCount', { count: selectedIds.length })}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {onMoveToday && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={onMoveToday}
          >
            <Sun className="size-3" />
            {t('inbox.scheduleToday')}
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={onMoveTomorrow}
        >
          <Sunrise className="size-3" />
          {t('common.moveTomorrow')}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="xs" variant="outline" disabled={disabled}>
              <Flag className="size-3" />
              {t('bulk.changePriority')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[128px]">
            {PRIORITY_OPTIONS_DESC.map((p) => (
              <DropdownMenuItem key={p.value} onSelect={() => onSetPriority(p.value)}>
                <Flag className="size-3.5" style={{ color: p.colorVar }} />
                {p.longLabel}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="xs" variant="outline" disabled={disabled}>
              <FolderKanban className="size-3" />
              {t('bulk.moveToList')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-56 min-w-[136px] overflow-y-auto">
            <DropdownMenuItem onSelect={() => onMoveCategory('')}>
              {t('common.uncategorized')}
            </DropdownMenuItem>
            {catList.map((cat) => (
              <DropdownMenuItem key={cat.id} onSelect={() => onMoveCategory(cat.id)}>
                <span className="truncate">{cat.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          type="button"
          size="xs"
          variant="destructiveOutline"
          disabled={disabled}
          onClick={onDelete}
        >
          <Trash2 className="size-3" />
          {t('common.delete')}
        </Button>

        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={t('bulk.clearSelectionAria')}
          onClick={onCancel}
        >
          <X className="size-3.5" />
          {t('bulk.clearSelectionAria')}
        </Button>
      </div>
    </div>
  );
}
