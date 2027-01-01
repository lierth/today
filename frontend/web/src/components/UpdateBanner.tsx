import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { checkServerVersion, clearLegacyCachesAndReload } from '@/lib/pwa';
import { useI18n } from '@/lib/i18n';
import { Button } from './ui/button';

/**
 * In-flow update banner shown at the top of <main> when /api/version reports a newer build.
 * Clears stale precaches and reloads in a single click without overlapping cards or status bars.
 */
export function UpdateBanner() {
  const { t } = useI18n();
  const [newBuild, setNewBuild] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [reloading, setReloading] = useState(false);
  const lastCheck = useRef(0);

  useEffect(() => {
    const probe = async () => {
      const now = Date.now();
      if (now - lastCheck.current < 3_000) return;
      lastCheck.current = now;
      const hit = await checkServerVersion();
      if (hit) setNewBuild(hit);
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') void probe();
    };
    const interval = window.setInterval(() => void probe(), 60_000);
    window.addEventListener('pageshow', probe);
    document.addEventListener('visibilitychange', onVisible);
    void probe();

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pageshow', probe);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!newBuild || dismissed) return null;

  return (
    <div
      role="status"
      className="mb-3 flex items-center justify-between gap-2.5 rounded-[10px] border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--fg)] shadow-[var(--shadow-card)]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="size-2 shrink-0 rounded-full bg-[var(--accent)]" />
        <span className="truncate">{t('update.banner')}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          size="xs"
          disabled={reloading}
          className="bg-[var(--accent)] text-[var(--accent-fg)] hover:brightness-110"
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
          onClick={() => setDismissed(true)}
          className="grid size-6 place-items-center rounded-[4px] opacity-70 hover:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
