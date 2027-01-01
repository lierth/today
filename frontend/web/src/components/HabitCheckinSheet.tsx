import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Check, Loader2, Minus, Play, Plus, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Habit, HabitTimer } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys } from '@/lib/queries';
import { isoDate } from '@/lib/schedule';
import { formatElapsed } from '@/lib/icons';
import { useIsMobile } from '@/lib/useIsMobile';
import { useModalHistory } from '@/lib/useModalHistory';
import { haptic } from '@/lib/haptics';
import { estimateNextStreak, formatHabitCheckinToast } from '@/lib/delight';
import { useI18n } from '@/lib/i18n';
import { notifyMacHostDataChanged } from './PushSettings';
import { Button } from './ui/button';
import { DatePicker } from './ui/date-picker';
import { Input } from './ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet';
import { cn } from '@/lib/utils';

interface EntryDraft {
  enabled: boolean;
  value: string;
  durationSec: number;
}

export function HabitCheckinSheet({
  habit,
  activeTimers = [],
  todayKey,
  open,
  onOpenChange,
  onSaved,
}: {
  habit: Habit | null;
  activeTimers?: HabitTimer[];
  todayKey?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKey || isoDate(new Date()));
  const [entries, setEntries] = useState<Record<string, EntryDraft>>({});
  const [note, setNote] = useState('');
  const [photoPath, setPhotoPath] = useState('');
  const [photoURL, setPhotoURL] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !habit) return;
    setDate(todayKey || isoDate(new Date()));
    setNote('');
    setPhotoPath('');
    setPhotoURL('');
    const init: Record<string, EntryDraft> = {};
    habit.subprojects.forEach((sp, idx) => {
      init[sp.id] = {
        enabled: habit.subprojects.length === 1 || idx === 0,
        value: String(sp.step > 0 ? sp.step : 1),
        durationSec: 0,
      };
    });
    setEntries(init);
  }, [open, habit, todayKey]);

  const habitTimers = habit ? activeTimers.filter((t) => t.habit_id === habit.id) : [];

  useEffect(() => {
    if (!open || habitTimers.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, habitTimers.length]);

  const close = () => {
    if (busy || uploading) return;
    onOpenChange(false);
  };
  const { dismiss } = useModalHistory(open, close, 'habit-checkin');

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.habits }),
      queryClient.invalidateQueries({ queryKey: ['habit-stats'] }),
      queryClient.invalidateQueries({ queryKey: ['habit-timeline'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
    ]);
  };

  const toggleSub = (id: string) => {
    setEntries((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      return { ...prev, [id]: { ...cur, enabled: !cur.enabled } };
    });
  };

  const bumpSub = (id: string, delta: number) => {
    setEntries((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const n = Math.max(0, Number(cur.value || '0') + delta);
      return {
        ...prev,
        [id]: {
          ...cur,
          enabled: true,
          value: String(Math.round(n * 100) / 100),
        },
      };
    });
  };

  const handlePhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const res = await api.uploadMedia(file);
      setPhotoPath(res.path);
      setPhotoURL(res.url);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const startTimer = async (spId: string) => {
    if (!habit) return;
    try {
      await api.startHabitTimer(habit.id, spId);
      await invalidate();
      toast.success(t('habits.timerStarted'));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const stopTimerIntoEntry = async (spId: string) => {
    if (!habit) return;
    try {
      const res = await api.stopHabitTimer(habit.id, {
        subproject_id: spId,
        commit: false,
      });
      const mins = Math.max(0.1, Math.round((res.duration_sec / 60) * 100) / 100);
      setEntries((prev) => ({
        ...prev,
        [spId]: {
          enabled: true,
          value: String(mins),
          durationSec: res.duration_sec,
        },
      }));
      await invalidate();
      notifyMacHostDataChanged();
      toast.success(t('habits.timerStopped', { elapsed: formatElapsed(res.duration_sec) }));
    } catch (err) {
      toast.error(formatUserError(err));
    }
  };

  const submit = async () => {
    if (!habit || busy || uploading) return;
    const payload = habit.subprojects
      .filter((sp) => entries[sp.id]?.enabled)
      .map((sp) => ({
        subproject_id: sp.id,
        value: Number(entries[sp.id]?.value || '0'),
        duration_sec: entries[sp.id]?.durationSec || 0,
      }))
      .filter((e) => Number.isFinite(e.value) && e.value > 0);
    if (payload.length === 0) {
      toast.error(t('habits.checkinInvalid'));
      return;
    }
    setBusy(true);
    try {
      await api.checkinHabit(habit.id, {
        date_local: date,
        note: note.trim(),
        photo_path: photoPath || undefined,
        entries: payload,
      });
      await invalidate();
      notifyMacHostDataChanged();
      haptic('success');
      toast.success(
        formatHabitCheckinToast({
          name: habit.name,
          nextStreak: estimateNextStreak(habit, date),
        }),
      );
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  const resolvedTodayKey = todayKey || isoDate(new Date());
  const yesterdayKey = (() => {
    const d = new Date(`${resolvedTodayKey}T12:00:00`);
    d.setDate(d.getDate() - 1);
    return isoDate(d);
  })();

  const body = habit ? (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto px-4 pt-2 pb-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span className="shrink-0 text-[12.5px] font-medium text-[var(--muted)]">
            {t('habits.checkinDate')}
          </span>
          <DatePicker
            ariaLabel={t('habits.checkinDate')}
            value={date}
            onChange={setDate}
            maxDate={resolvedTodayKey}
            quickPresets={[
              { label: t('common.today'), value: resolvedTodayKey },
              { label: t('common.yesterday'), value: yesterdayKey },
            ]}
            className="w-[164px] shrink-0"
          />
        </div>

        <div className="space-y-2">
          {habit.subprojects.map((sp) => {
            const draft = entries[sp.id] ?? { enabled: false, value: String(sp.step), durationSec: 0 };
            const running = habitTimers.find((t) => t.subproject_id === sp.id);
            const elapsedSec = running
              ? Math.max(0, Math.floor((nowMs - new Date(running.started_at).getTime()) / 1000))
              : 0;
            return (
              <div
                key={sp.id}
                className={cn(
                  'rounded-[11px] border p-2.5 transition-colors',
                  draft.enabled
                    ? 'border-[var(--line-strong)] bg-[var(--surface)]'
                    : 'border-[var(--line)] bg-[var(--card-2)] opacity-75',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => toggleSub(sp.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-[6px] border transition-colors',
                        draft.enabled
                          ? 'border-transparent text-white'
                          : 'border-[var(--line-strong)] bg-[var(--surface)]',
                      )}
                      style={draft.enabled ? { backgroundColor: sp.color || 'var(--accent)' } : undefined}
                    >
                      {draft.enabled && <Check className="size-3.5 stroke-[2.6]" />}
                    </span>
                    <span className="truncate text-[13.5px] font-medium text-[var(--fg)]">
                      {sp.name}
                    </span>
                    <span className="shrink-0 text-[11.5px] text-[var(--muted)]">{sp.unit}</span>
                  </button>

                  {sp.kind === 'timed' && (
                    <Button
                      type="button"
                      size="xs"
                      variant={running ? 'destructiveOutline' : 'outline'}
                      onClick={() =>
                        void (running ? stopTimerIntoEntry(sp.id) : startTimer(sp.id))
                      }
                    >
                      {running ? (
                        <>
                          <Square className="size-3 fill-current" />
                          <span className="font-mono tabular-nums">{formatElapsed(elapsedSec)}</span>
                        </>
                      ) : (
                        <>
                          <Play className="size-3 fill-current" />
                          {t('habits.timerBadge')}
                        </>
                      )}
                    </Button>
                  )}
                </div>

                {draft.enabled && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label={t('habits.decreaseAria', { name: sp.name })}
                      onClick={() => bumpSub(sp.id, -(sp.step || 1))}
                    >
                      <Minus className="size-3.5" />
                    </Button>
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      aria-label={t('habits.valueAria', { name: sp.name })}
                      value={draft.value}
                      onChange={(e) =>
                        setEntries((prev) => ({
                          ...prev,
                          [sp.id]: { ...draft, value: e.target.value, durationSec: 0 },
                        }))
                      }
                      className="h-9 text-center font-mono tabular-nums"
                    />
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label={t('habits.increaseAria', { name: sp.name })}
                      onClick={() => bumpSub(sp.id, sp.step || 1)}
                    >
                      <Plus className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <textarea
          aria-label={t('habits.noteAria')}
          placeholder={t('common.optionalNote')}
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="notes"
        />

        <div className="flex items-center gap-2.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => void handlePhoto(e.target.files?.[0])}
          />
          {photoURL ? (
            <div className="relative">
              <img
                src={photoURL}
                alt={t('habits.photoAlt')}
                className="size-16 rounded-[10px] border border-[var(--line)] object-cover"
              />
              <button
                type="button"
                aria-label={t('habits.removePhotoAria')}
                onClick={() => {
                  setPhotoPath('');
                  setPhotoURL('');
                }}
                className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-[var(--ink)] text-[var(--ink-fg)] shadow"
              >
                <X className="size-3" />
              </button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? <Loader2 className="size-3.5 spinning" /> : <Camera className="size-3.5" />}
              {uploading ? t('common.uploading') : t('habits.addPhoto')}
            </Button>
          )}
        </div>
      </div>

      <div
        className={cn(
          'flex shrink-0 items-center gap-2 border-t border-[var(--line-2)] bg-[var(--surface)] px-4 pt-3',
          isMobile ? 'pb-[var(--safe-bottom)]' : 'pb-3',
        )}
      >
        <Button type="button" variant="secondary" className="flex-1" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          className="flex-[1.6]"
          disabled={busy || uploading}
          onClick={() => void submit()}
        >
          {busy ? t('common.submitting') : t('habits.submitCheckin')}
        </Button>
      </div>
    </div>
  ) : null;

  if (isMobile) {
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true);
          else dismiss();
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          onOpenAutoFocus={(e) => {
            if (!window.matchMedia?.('(pointer: fine)').matches) e.preventDefault();
          }}
          className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden bg-[var(--bg)] p-0"
        >
          <SheetHeader className="shrink-0 border-b border-[var(--line-2)] px-4 pt-1 pb-2.5">
            <SheetTitle className="text-center text-[15px] font-semibold">
              {habit ? t('habits.checkinTitle', { name: habit.name }) : t('habits.checkinLabel')}
            </SheetTitle>
            <SheetDescription className="sr-only">{t('habits.checkinDesc')}</SheetDescription>
          </SheetHeader>
          {body}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[84dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[440px]">
        <DialogHeader className="shrink-0 border-b border-[var(--line-2)] px-4 py-3">
          <DialogTitle className="text-[15px]">
            {habit ? t('habits.checkinTitle', { name: habit.name }) : t('habits.checkinLabel')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('habits.checkinDesc')}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}
