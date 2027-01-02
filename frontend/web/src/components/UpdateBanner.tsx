import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';
import {
  checkServerVersion,
  clearLegacyCachesAndReload,
  subscribeServerBuild,
} from '@/lib/pwa';
import { useI18n } from '@/lib/i18n';
import { Button } from './ui/button';

/**
 * Global floating update toast portaled to document.body when any API response
 * header or /api/version reports a newer build.
 * Clears stale precaches and reloads in a single click across mobile, tablet, web, and desktop shells.
 */
export function UpdateBanner() {
  const { t } = useI18n();
  const [newBuild, setNewBuild] = useState<string | null>(null);
  const [dismissedBuild, setDismissedBuild] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const lastCheck = useRef(0);

  useEffect(() => {
    const unsubscribe = subscribeServerBuild((hit) => setNewBuild(hit));

    const probe = async () => {
      const now = Date.now();
      if (now - lastCheck.current < 1_500) return;
      lastCheck.current = now;
      const hit = await checkServerVersion();
      if (hit) setNewBuild(hit);
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') void probe();
    };
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void probe();
    }, 10_000);
    window.addEventListener('pageshow', probe);
    window.addEventListener('focus', probe);
    window.addEventListener('online', probe);
    document.addEventListener('visibilitychange', onVisible);
    void probe();

    return () => {
      unsubscribe();
      window.clearInterval(interval);
      window.removeEventListener('pageshow', probe);
      window.removeEventListener('focus', probe);
      window.removeEventListener('online', probe);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!newBuild || dismissedBuild === newBuild || typeof document === 'undefined') return null;

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--mobile-safe-top)+8px)] z-[var(--z-toast)] flex justify-center px-3 md:top-[calc(var(--desktop-top-offset)+12px)] md:px-4">
      <div
        role="status"
        aria-live="polite"
        className="update-toast-enter pointer-events-auto flex w-full max-w-[390px] items-center justify-between gap-3 rounded-[14px] border border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--surface)_92%,transparent)] py-2.5 pr-2.5 pl-3.5 text-[13px] font-medium text-[var(--fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),var(--shadow-popover)] backdrop-blur-xl backdrop-saturate-150 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),var(--shadow-popover)] md:w-auto md:min-w-[320px] md:max-w-[440px]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="relative flex size-2 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <span className="today-tick-pulse absolute inline-flex size-3 rounded-full bg-[var(--accent)]/40" />
            <span className="relative inline-flex size-2 rounded-full bg-[var(--accent)]" />
          </span>
          <span className="truncate">{t('update.banner')}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="xs"
            disabled={reloading}
            className="rounded-full bg-[var(--accent)] px-3 text-[var(--accent-fg)] hover:brightness-110"
            onClick={() => {
              setReloading(true);
              void clearLegacyCachesAndReload();
            }}
          >
            <RefreshCw className={reloading ? 'size-3 spinning' : 'size-3'} />
            {t('update.refreshNow')}
          </Button>
          <button
            type="button"
            aria-label={t('update.dismissAria')}
            onClick={() => setDismissedBuild(newBuild)}
            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
