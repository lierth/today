import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Copy, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CaptureTokenCreated } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useConfirm } from '@/components/Confirm';
import { Panel } from './ui/panel';
import { Button } from './ui/button';
import { Collapsible } from './ui/collapsible';
import { Skeleton } from './ui/skeleton';
import { cn } from '@/lib/utils';

const CAPTURE_TOKEN_KEY = ['capture-token'] as const;

/**
 * Manages the per-user Siri / iOS Shortcuts quick-capture Bearer token.
 * Plaintext token is held strictly in transient React state and cleared on unmount.
 */
export function QuickCaptureSettings() {
  const { t } = useI18n();
  const client = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [freshToken, setFreshToken] = useState<CaptureTokenCreated | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const statusQuery = useQuery({
    queryKey: CAPTURE_TOKEN_KEY,
    queryFn: api.captureTokenStatus,
  });

  useEffect(() => () => setFreshToken(null), []);

  const status = statusQuery.data;
  const endpoint = freshToken?.endpoint || status?.endpoint || `${window.location.origin}/api/v2/capture`;

  const copyText = async (value: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(okMsg);
    } catch {
      toast.error(t('capture.copyFailed'));
    }
  };

  const handleGenerate = async (isRegenerate: boolean) => {
    if (isRegenerate) {
      const ok = await confirm(
        t('capture.regenConfirmTitle'),
        t('capture.regenConfirmDesc'),
        true,
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      const created = await api.createCaptureToken();
      setFreshToken(created);
      await client.invalidateQueries({ queryKey: CAPTURE_TOKEN_KEY });
      toast.success(t('capture.createdToast'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    const ok = await confirm(
      t('capture.revokeConfirmTitle'),
      t('capture.revokeConfirmDesc'),
      true,
    );
    if (!ok) return;
    setBusy(true);
    try {
      await api.revokeCaptureToken();
      setFreshToken(null);
      await client.invalidateQueries({ queryKey: CAPTURE_TOKEN_KEY });
      toast.success(t('capture.revokedToast'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      id="capture"
      className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
    >
      <div className="section-title px-1">{t('capture.heading')}</div>
      <Panel className="space-y-3 p-3.5">
        {statusQuery.isPending && !status ? (
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-8 w-24 rounded-[var(--radius-control)]" />
          </div>
        ) : status?.configured || freshToken ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <KeyRound className="size-3.5 shrink-0 text-[var(--accent)]" />
                <code className="truncate font-mono text-[12.5px] font-medium text-[var(--fg)]">
                  {freshToken?.prefix || status?.prefix || 'tdc_...'}
                </code>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleGenerate(true)}
                >
                  <RefreshCw className="size-3.5" />
                  {t('capture.regenerate')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructiveOutline"
                  disabled={busy}
                  onClick={() => void handleRevoke()}
                >
                  <Trash2 className="size-3.5" />
                  {t('capture.revoke')}
                </Button>
              </div>
            </div>

            {freshToken && (
              <div className="space-y-1.5 rounded-[9px] border border-[var(--accent-line)] bg-[var(--accent-soft)]/50 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[var(--accent)]">
                    {t('capture.onceNotice')}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => void copyText(freshToken.token, t('capture.tokenCopied'))}
                  >
                    <Copy className="size-3" />
                    {t('capture.copyToken')}
                  </Button>
                </div>
                <code className="block break-all font-mono text-[11.5px] text-[var(--fg)]">
                  {freshToken.token}
                </code>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--line-2)] bg-[var(--surface-2)]/70 px-2.5 py-1.5">
              <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--fg-2)]">
                {endpoint}
              </code>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => void copyText(endpoint, t('capture.endpointCopied'))}
              >
                <Copy className="size-3" />
                {t('capture.copyUrl')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--fg)]">
              <KeyRound className="size-4 text-[var(--muted)]" />
              {t('capture.unconfigured')}
            </span>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void handleGenerate(false)}
            >
              {t('capture.generate')}
            </Button>
          </div>
        )}

        <div className="border-t border-[var(--line-2)] pt-2">
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-[12px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--fg)]"
          >
            <span>{t('capture.guideToggle')}</span>
            <ChevronRight
              className={cn(
                'size-3.5 transition-transform duration-[200ms] ease-[var(--ease-out)]',
                guideOpen && 'rotate-90',
              )}
            />
          </button>
          <Collapsible open={guideOpen}>
            <ol className="mt-2 list-decimal space-y-1 pl-4 text-[11.5px] leading-relaxed text-[var(--fg-2)]">
              <li>{t('capture.step1')}</li>
              <li>{t('capture.step2')}</li>
              <li>{t('capture.step3')}</li>
            </ol>
          </Collapsible>
        </div>
      </Panel>
    </section>
  );
}
