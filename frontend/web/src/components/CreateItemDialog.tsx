import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { InboxPayload, Item, Priority, TodayPayload } from '@today/shared';
import { extractLocalHints, resolveHashTargets, useParsedTitle } from '@/lib/useParsedTitle';
import { flagsForPriority } from '@/lib/priority';
import { itemClock } from '@/lib/schedule';
import { api, formatUserError } from '@/lib/api';
import { useRefreshLists } from '@/lib/queries';
import { useI18n } from '@/lib/i18n';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from './ui/sheet';
import { useIsMobile } from '@/lib/useIsMobile';
import { isFinePointer, useModalHistory } from '@/lib/useModalHistory';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { ScheduleFields } from './ScheduleFields';
import { CategoryPicker } from './CategoryPicker';
import { TaskMetaFields, type TaskMetaValues } from './TaskMetaFields';

export interface CreateItemDefaults {
  date?: string;
  inbox?: boolean;
  priority?: Priority;
  important?: boolean;
  urgent?: boolean;
}

function makeInitialMeta(defaults?: CreateItemDefaults): TaskMetaValues {
  return {
    priority: defaults?.priority ?? 0,
    important: defaults?.important ?? false,
    urgent: defaults?.urgent ?? false,
    inbox: defaults?.inbox ?? false,
    reminder_at: null,
    tag_ids: [],
  };
}

export interface CreateItemDraft {
  title?: string;
  description?: string;
}

export function CreateItemDialog({
  open,
  onOpenChange,
  defaults,
  initialDraft,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults?: CreateItemDefaults;
  initialDraft?: CreateItemDraft;
}) {
  const client = useQueryClient();
  const refresh = useRefreshLists();
  const isMobile = useIsMobile();
  const { draft: title, read, parsed, reading } = useParsedTitle();
  const [date, setDate] = useState<string | undefined>(defaults?.date);
  const [time, setTime] = useState<string>();
  const { t } = useI18n();
  const [repeat, setRepeat] = useState<string>();
  const [category, setCategory] = useState('');
  const [notes, setNotes] = useState('');
  const [meta, setMeta] = useState<TaskMetaValues>(() => makeInitialMeta(defaults));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const prevOpen = useRef(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const hints = title.trim() ? extractLocalHints(title) : null;

  function resetDraft(nextDefaults?: CreateItemDefaults, draft?: CreateItemDraft) {
    read(draft?.title ?? '');
    setDate(nextDefaults?.date);
    setTime(undefined);
    setRepeat(undefined);
    setNotes(draft?.description ?? '');
    setCategory('');
    setMeta(makeInitialMeta(nextDefaults));
    setError('');
  }

  // Always reset on close and sync fresh defaults/draft on every false -> true open transition.
  useEffect(() => {
    if (open && !prevOpen.current) {
      resetDraft(defaults, initialDraft);
    } else if (!open && prevOpen.current) {
      resetDraft(defaults);
    }
    prevOpen.current = open;
  }, [
    open,
    defaults?.date,
    defaults?.inbox,
    defaults?.priority,
    defaults?.important,
    defaults?.urgent,
    initialDraft?.title,
    initialDraft?.description,
  ]);

  function close() {
    if (busy) return;
    resetDraft(defaults);
    onOpenChange(false);
  }

  const { dismiss: dismissCreate } = useModalHistory(open, close, 'create-item');

  async function save() {
    if (!title.trim() || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await reading();
      const local = extractLocalHints(title);
      const targetDate = meta.inbox ? '' : (date ?? result?.date ?? '');
      const resolved = await resolveHashTargets(local.hashNames);
      const matchedCatId = category || resolved.category_id || '';
      const mergedTags = Array.from(new Set([...meta.tag_ids, ...resolved.tags]));
      const priFlags =
        local.priority !== undefined
          ? flagsForPriority(local.priority)
          : {
              priority: meta.priority,
              important: meta.important,
              urgent: meta.urgent,
            };
      const finalTitle = result?.title || local.cleanedTitle || title.trim();
      const finalTime = meta.inbox ? '' : (time ?? result?.time ?? '');
      const finalRrule = (repeat ?? result?.rrule ?? '').trim();
      const finalInbox = meta.inbox || !targetDate;
      const nowIso = new Date().toISOString();
      const tempId = `temp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const tempItem: Item = {
        id: tempId,
        title: finalTitle,
        description: notes,
        all_day: !finalTime,
        date_local: finalInbox ? '' : targetDate,
        status: 'open',
        pinned: false,
        sort_key: Number.MAX_SAFE_INTEGER,
        category_id: matchedCatId || undefined,
        inbox: finalInbox,
        rrule: finalRrule || undefined,
        reminder_at: meta.reminder_at ?? null,
        ...priFlags,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const payload = {
        title: finalTitle,
        parsed: true,
        date: targetDate,
        time: finalTime,
        rrule: finalRrule,
        description: notes,
        category_id: matchedCatId,
        ...priFlags,
        inbox: finalInbox,
        reminder_at: meta.reminder_at,
        tags: mergedTags.length ? mergedTags : undefined,
      };

      const prevToday = client.getQueryData<TodayPayload>(['today']);
      const prevInbox = client.getQueryData<InboxPayload>(['inbox']);
      if (finalInbox) {
        client.setQueryData<InboxPayload>(['inbox'], (cur) =>
          cur ? { ...cur, items: [tempItem, ...(cur.items ?? [])] } : cur,
        );
      } else if (prevToday?.day?.key && targetDate === prevToday.day.key) {
        client.setQueryData<TodayPayload>(['today'], (cur) =>
          cur
            ? { ...cur, total: cur.total + 1, items: [...(cur.items ?? []), tempItem] }
            : cur,
        );
      }

      // Close immediately once validated; persist and reconcile in the background.
      resetDraft(defaults);
      onOpenChange(false);
      saving.current = false;
      setBusy(false);

      void api
        .create(payload)
        .then((item) => {
          if (item?.id) {
            client.setQueryData<TodayPayload>(['today'], (cur) =>
              cur?.items?.some((it) => it.id === tempId)
                ? { ...cur, items: cur.items.map((it) => (it.id === tempId ? item : it)) }
                : cur,
            );
            client.setQueryData<InboxPayload>(['inbox'], (cur) =>
              cur?.items?.some((it) => it.id === tempId)
                ? { ...cur, items: cur.items.map((it) => (it.id === tempId ? item : it)) }
                : cur,
            );
          }
          void refresh();
          toast.success(t('createDialog.added'), {
            description: [item.inbox ? t('common.inbox') : item.date_local, itemClock(item), item.title]
              .filter(Boolean)
              .join(' · '),
          });
        })
        .catch((e) => {
          if (prevToday !== undefined) client.setQueryData(['today'], prevToday);
          if (prevInbox !== undefined) client.setQueryData(['inbox'], prevInbox);
          toast.error(formatUserError(e));
        });
      return;
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const formBody = (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset
        disabled={busy}
        className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto px-4 pt-3 pb-4"
      >
        <div className="space-y-1.5">
          <Input
            ref={titleInputRef}
            aria-label={t('createDialog.titleAria')}
            placeholder={t('createDialog.titlePlaceholder')}
            value={title}
            maxLength={200}
            onChange={(e) => read(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229))
                e.preventDefault();
            }}
          />
          {hints && hints.extraTags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {hints.extraTags.map((tag) => (
                <Badge
                  key={`${tag.kind}:${tag.text}`}
                  variant={tag.kind === 'priority' ? 'accent' : 'subtle'}
                >
                  {tag.label}
                </Badge>
              ))}
            </div>
          )}
        </div>
        {!meta.inbox && (
          <ScheduleFields
            date={date ?? parsed?.date ?? ''}
            time={time ?? parsed?.time ?? ''}
            repeat={repeat ?? parsed?.rrule ?? ''}
            onDate={(v) => {
              setDate(v);
              if (v) setMeta((m) => ({ ...m, inbox: false }));
            }}
            onTime={setTime}
            onRepeat={setRepeat}
          />
        )}
        <CategoryPicker value={category} onChange={setCategory} />
        <TaskMetaFields
          values={meta}
          onChange={(patch) => {
            setMeta((m) => ({ ...m, ...patch }));
            if (patch.inbox) setDate('');
          }}
        />
        <textarea
          aria-label={t('common.note')}
          placeholder={t('common.note')}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          className="notes"
        />
        {error && (
          <p role="alert" className="text-[12px] text-[var(--error)]">
            {error}
          </p>
        )}
      </fieldset>
      {isMobile ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-[var(--line-2)] bg-[var(--surface)] px-4 pt-3 pb-[var(--safe-bottom)]">
          <Button
            type="button"
            variant="secondary"
            className="flex-1"
            disabled={busy}
            onClick={close}
          >
            {t('common.cancel')}
          </Button>
          <Button className="flex-[1.6]" disabled={!title.trim() || busy}>
            {busy ? t('common.adding') : t('common.add')}
          </Button>
        </div>
      ) : (
        <DialogFooter className="shrink-0 border-t border-[var(--line-2)] px-4 py-3">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!title.trim() || busy}>
            {busy ? t('common.adding') : t('common.add')}
          </Button>
        </DialogFooter>
      )}
    </form>
  );

  if (isMobile) {
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!busy) {
            if (!next) dismissCreate();
            else onOpenChange(next);
          }
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          data-morph-target="create-item"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (isFinePointer()) {
              titleInputRef.current?.focus();
            }
          }}
          className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden bg-[var(--surface)] p-0"
        >
          <SheetHeader className="shrink-0 border-b border-[var(--line-2)] px-4 pt-1 pb-2.5">
            <SheetTitle className="text-center text-[15px] font-semibold">
              {t('nav.addTask')}
            </SheetTitle>
            <SheetDescription className="sr-only">{t('createDialog.desc')}</SheetDescription>
          </SheetHeader>
          {formBody}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          if (!next) dismissCreate();
          else onOpenChange(next);
        }
      }}
    >
      <DialogContent
        data-morph-target="create-item"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          if (isFinePointer()) {
            titleInputRef.current?.focus();
          }
        }}
        className="flex max-h-[90dvh] max-w-[540px] flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 border-b border-[var(--line-2)] px-4 py-3 pr-12">
          <DialogTitle>{t('nav.addTask')}</DialogTitle>
          <DialogDescription className="sr-only">{t('createDialog.desc')}</DialogDescription>
        </DialogHeader>
        {formBody}
      </DialogContent>
    </Dialog>
  );
}
