import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useParsedTitle } from '@/lib/useParsedTitle';
import { itemClock } from '@/lib/schedule';
import { api } from '@/lib/api';
import { useRefreshLists } from '@/lib/queries';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { ScheduleFields } from './ScheduleFields';
import { CategoryPicker } from './CategoryPicker';

export function CreateItemDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const refresh = useRefreshLists();
  const { draft: title, read, parsed, reading } = useParsedTitle();
  const [date, setDate] = useState<string>();
  const [time, setTime] = useState<string>();
  const [repeat, setRepeat] = useState<string>();
  const [category, setCategory] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);

  function reset() {
    read('');
    setDate(undefined);
    setTime(undefined);
    setRepeat(undefined);
    setNotes('');
    setCategory('');
    setError('');
    onOpenChange(false);
  }

  async function save() {
    if (!title.trim() || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      // An explicit empty value (all day, no repeat) overrides a typed time or repeat.
      const result = await reading();
      const item = await api.create({
        title: result?.title || title.trim(),
        parsed: true,
        date: date ?? result?.date ?? '',
        time: time ?? result?.time ?? '',
        rrule: (repeat ?? result?.rrule ?? '').trim(),
        description: notes,
        category_id: category,
      });
      await refresh();
      reset();
      toast.success('已添加', {
        description: [item.date_local, itemClock(item), item.title].filter(Boolean).join(' · '),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-[500px] gap-0 overflow-hidden p-0">
        <DialogHeader className="px-4 py-3.5 pr-12">
          <DialogTitle>添加事项</DialogTitle>
          <DialogDescription className="sr-only">填写标题、时间和分类</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-3 overflow-y-auto px-4 pt-1 pb-4">
            <Input
              aria-label="事项标题"
              placeholder="要做什么？例如 明天 15:00 开会"
              value={title}
              maxLength={200}
              onChange={(e) => read(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229))
                  e.preventDefault();
              }}
            />
            <ScheduleFields
              date={date ?? parsed?.date ?? ''}
              time={time ?? parsed?.time ?? ''}
              repeat={repeat ?? parsed?.rrule ?? ''}
              onDate={setDate}
              onTime={setTime}
              onRepeat={setRepeat}
            />
            <CategoryPicker value={category} onChange={setCategory} />
            <textarea
              aria-label="备注"
              placeholder="备注"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="notes"
            />
            {error && <p role="alert">{error}</p>}
          </fieldset>
          <DialogFooter className="border-t border-[var(--line-2)] px-4 py-3">
            <Button type="button" variant="secondary" disabled={busy} onClick={reset}>
              取消
            </Button>
            <Button disabled={!title.trim() || busy}>{busy ? '添加中…' : '添加'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
