import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Square } from 'lucide-react';
import { toast } from 'sonner';
import { api, formatUserError } from '@/lib/api';
import { keys, useFocus, useStopFocus } from '@/lib/queries';
import { haptic } from '@/lib/haptics';
import { useI18n } from '@/lib/i18n';

export function formatFocusClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Floating frosted pill tracking the active focus session.
 * Uses a local 1s timer so parent shell trees never re-render every second.
 */
export function FocusPill() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const focusQuery = useFocus();
  const stopFocus = useStopFocus();
  const session = focusQuery.data?.focus ?? null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const finishedRef = useRef<string>('');

  useEffect(() => {
    if (!session) {
      finishedRef.current = '';
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [session?.started_at, session?.mode, session?.ends_at]);

  useEffect(() => {
    if (!session || session.mode !== 'countdown' || !session.ends_at) return;
    const endMs = Date.parse(session.ends_at);
    if (!Number.isFinite(endMs)) return;
    if (nowMs < endMs) return;
    if (finishedRef.current === session.started_at) return;
    finishedRef.current = session.started_at;

    haptic('success');
    const itemId = session.item_id;
    const title = session.title;
    toast.success(t('focus.completedToast', { title }), {
      action: itemId
        ? {
            label: t('focus.markDone'),
            onClick: () => {
              void api
                .patch(itemId, { status: 'done' })
                .then(() => {
                  void queryClient.invalidateQueries({ queryKey: keys.today });
                  void queryClient.invalidateQueries({ queryKey: keys.counts });
                })
                .catch((err) => toast.error(formatUserError(err)));
            },
          }
        : undefined,
    });
    stopFocus.mutate();
  }, [nowMs, session, stopFocus, t, queryClient]);

  if (!session) return null;

  const startedMs = Date.parse(session.started_at);
  const endsMs = session.ends_at ? Date.parse(session.ends_at) : Number.NaN;
  const displaySec =
    session.mode === 'countdown' && Number.isFinite(endsMs)
      ? Math.max(0, Math.ceil((endsMs - nowMs) / 1000))
      : Number.isFinite(startedMs)
        ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
        : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      data-focus-pill="1"
      className="focus-pill-enter fixed bottom-[calc(58px+var(--safe-bottom-bar)-var(--bottom-fix,0px))] left-[calc(16px+env(safe-area-inset-left))] z-[var(--z-chrome)] flex max-w-[calc(100vw-88px-env(safe-area-inset-left)-env(safe-area-inset-right))] items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--surface)_90%,transparent)] py-1.5 pr-1.5 pl-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.65),var(--shadow-popover)] [backdrop-filter:var(--glass-popover)] [-webkit-backdrop-filter:var(--glass-popover)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),var(--shadow-popover)] md:right-[calc(20px+env(safe-area-inset-right))] md:bottom-[calc(20px+env(safe-area-inset-bottom))] md:left-auto md:max-w-[300px]"
    >
      <span className="relative flex size-2 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="today-tick-pulse absolute inline-flex size-3 rounded-full bg-[var(--accent)]/40" />
        <span className="relative inline-flex size-2 rounded-full bg-[var(--accent)]" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--fg)]">
        {session.title}
      </span>
      <span className="shrink-0 font-mono text-[12.5px] font-semibold tabular-nums text-[var(--accent)]">
        {formatFocusClock(displaySec)}
      </span>
      <button
        type="button"
        aria-label={t('focus.stopAria')}
        onClick={() => {
          haptic('light');
          stopFocus.mutate();
        }}
        className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--fg-2)] transition-colors hover:bg-[var(--error-soft)] hover:text-[var(--error)] active:scale-[0.94]"
      >
        <Square className="size-2.5 fill-current" />
      </button>
    </div>
  );
}
