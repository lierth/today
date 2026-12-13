import { useRef, useState } from 'react';
import { Pin, PinOff, Repeat, Trash2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Item } from '@today/shared';
import { itemClock } from '@/lib/schedule';
import { api, type ItemPatchBody } from '@/lib/api';
import { keys, useDeleteItem, usePatchItem } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScheduleFields } from './ScheduleFields';
import { TimePicker } from './TimePicker';
import { CategoryPicker } from './CategoryPicker';
import { Separator } from '@/components/ui/separator';
import { Toggle } from './Toggle';
import { useConfirm } from './Confirm';

// Only send edited fields. A background refresh must not overwrite a draft or vice versa.
function changes(row: Item, draft: ItemPatchBody) {
  const next: ItemPatchBody = {};
  if (draft.title !== undefined && draft.title.trim() !== row.title)
    next.title = draft.title.trim();
  if (draft.description !== undefined && draft.description.trim() !== (row.description ?? ''))
    next.description = draft.description.trim();
  if (draft.date !== undefined && draft.date !== row.date_local) next.date = draft.date;
  if (draft.category_id !== undefined && draft.category_id !== (row.category_id ?? ''))
    next.category_id = draft.category_id;
  if (draft.pinned !== undefined && draft.pinned !== row.pinned) next.pinned = draft.pinned;
  const rule = draft.rrule?.trim() ?? row.rrule ?? '';
  const clock = (draft.time ?? itemClock(row)) || (rule ? '09:00' : '');
  if (clock !== itemClock(row)) next.time = clock;
  if (rule !== (row.rrule ?? '')) next.rrule = rule;
  return next;
}

// Close, Escape and a click outside all flush the draft before leaving.
export function ItemDrawer({ id, onClose }: { id: string; onClose: (nextId?: string) => void }) {
  const item = useQuery({ queryKey: keys.item(id), queryFn: () => api.item(id) });
  const patch = usePatchItem(id);
  const remove = useDeleteItem();
  const confirm = useConfirm();
  const client = useQueryClient();
  const [draft, setDraft] = useState<ItemPatchBody>({});
  const [saveError, setSaveError] = useState('');
  const lastSave = useRef<ReturnType<typeof patch.mutateAsync> | null>(null);
  const [saving, setSaving] = useState(false);
  const row = item.data;
  const title = draft.title ?? row?.title ?? '';
  const pinned = draft.pinned ?? row?.pinned ?? false;
  const pending = row ? changes(row, draft) : {};
  const dirty = Object.keys(pending).length > 0;
  const reschedule = row?.rrule && (pending.date !== undefined || pending.rrule !== undefined);

  function change(values: ItemPatchBody) {
    setDraft((current) => ({ ...current, ...values }));
    setSaveError('');
  }

  function autosave(values: ItemPatchBody) {
    const request = patch.mutateAsync({ id, patch: values });
    lastSave.current = request;
    void request
      .catch((error: Error) => setSaveError(error.message))
      .finally(() => {
        if (lastSave.current === request) lastSave.current = null;
      });
  }

  function blur(field: 'title' | 'description', target: EventTarget | null) {
    // A click on Done saves everything in one request.
    if (!(target instanceof HTMLElement && target.closest('fieldset, [data-slot="dialog-header"]')))
      return;
    const value = pending[field];
    if (value !== undefined && (value || field === 'description')) autosave({ [field]: value });
  }

  async function close(nextId?: string) {
    if (saving || remove.isPending) return;
    if (row && !title.trim()) {
      setSaveError('请填写标题');
      return;
    }
    setSaving(true);
    try {
      const saved = lastSave.current && (await lastSave.current);
      const next = saved?.item ? changes(saved.item, draft) : pending;
      if (
        reschedule &&
        !(await confirm(
          '调整重复安排？',
          '不再符合新安排的未完成事项及其备注会被移除。已完成的记录会保留。',
        ))
      )
        return;
      if (Object.keys(next).length) await patch.mutateAsync({ id, patch: next });
      if (nextId) {
        // A single day can be restored while the series is still in the trash.
        const master = await client.fetchQuery({
          queryKey: keys.item(nextId),
          queryFn: () => api.item(nextId),
          retry: false,
        });
        if (!master.rrule) {
          setSaveError('这组事项已停止重复');
          return;
        }
      }
      onClose(nextId);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogContent
        data-drawer="item"
        aria-label="事项详情"
        className="max-w-[500px] gap-0 overflow-hidden p-0"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">事项详情</DialogTitle>
        {row ? (
          <>
            <DialogHeader className="px-4 py-3 pr-12">
              <Input
                disabled={saving}
                aria-label="标题"
                aria-invalid={!title.trim()}
                value={title}
                onChange={(e) => change({ title: e.target.value })}
                onBlur={(e) => blur('title', e.relatedTarget)}
                maxLength={200}
                className="border-transparent px-1 font-medium md:text-[15px]"
              />
            </DialogHeader>
            <fieldset
              disabled={saving}
              className="min-w-0 space-y-3 overflow-y-auto px-4 pt-1 pb-3"
            >
              {row.series_id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] text-ctl-fg">{row.date_local}</span>
                  <TimePicker
                    value={draft.time ?? itemClock(row)}
                    onChange={(time) => change({ time })}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    onClick={() => void close(row.series_id)}
                  >
                    <Repeat /> 编辑整组
                  </Button>
                </div>
              ) : (
                <ScheduleFields
                  date={draft.date ?? row.date_local}
                  time={draft.time ?? itemClock(row)}
                  repeat={draft.rrule ?? row.rrule ?? ''}
                  onDate={(date) => change({ date })}
                  onTime={(time) => change({ time })}
                  onRepeat={(rrule) => change({ rrule })}
                />
              )}
              {row.rrule && (
                <p className="text-[11.5px] text-ctl-fg">修改会同步到后续未完成的事项</p>
              )}
              {row.carried_from && (
                <p className="text-[11.5px] text-ctl-fg">从 {row.carried_from} 顺延</p>
              )}
              <CategoryPicker
                value={draft.category_id ?? row.category_id ?? ''}
                onChange={(category_id) => {
                  change({ category_id });
                  autosave({ category_id });
                }}
              />
              <textarea
                aria-label="备注"
                value={draft.description ?? row.description ?? ''}
                rows={5}
                placeholder="备注"
                onChange={(e) => change({ description: e.target.value })}
                onBlur={(e) => blur('description', e.relatedTarget)}
                className="notes"
              />
              <Separator />
              <Toggle
                label="置顶"
                checked={pinned}
                onChange={(next) => {
                  change({ pinned: next });
                  autosave({ pinned: next });
                }}
                icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              />
            </fieldset>
            {saveError && (
              <p className="mx-4 mb-2" role="alert">
                {saveError}
              </p>
            )}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--line-2)] px-4 py-3">
              <Button
                variant="destructive"
                size="sm"
                aria-label="删除事项"
                disabled={saving || remove.isPending || patch.isPending}
                onClick={() => remove.mutate(row, { onSuccess: () => onClose() })}
              >
                <Trash2 className="size-3.5" /> 删除
              </Button>
              {(saveError || reschedule) && dirty ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  disabled={saving}
                  onClick={() => onClose()}
                >
                  放弃更改
                </Button>
              ) : (
                <span role="status" className="ml-auto text-right text-[11.5px] text-ctl-fg">
                  {saving || patch.isPending ? '正在保存…' : dirty ? '有未保存的更改' : '已保存'}
                </span>
              )}
              <Button size="sm" onClick={() => void close()} disabled={saving || remove.isPending}>
                {saving ? '保存中…' : '完成'}
              </Button>
            </div>
          </>
        ) : (
          <div className="p-4 pr-12">
            {item.error ? (
              <p role="alert">{item.error.message}</p>
            ) : (
              <p role="status">正在读取事项…</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
