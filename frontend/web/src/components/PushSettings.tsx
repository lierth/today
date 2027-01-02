import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, ExternalLink, Send } from 'lucide-react';
import { toast } from 'sonner';
import type { PushSubscriptionRecord } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys } from '@/lib/queries';
import { translate, useI18n } from '@/lib/i18n';
import { Panel } from './ui/panel';
import { Button } from './ui/button';
import { SegmentedTabs } from './SegmentedTabs';
import { Skeleton } from './ui/skeleton';
import { cn } from '@/lib/utils';

export interface MacNativeNotifyBridge {
  supported: boolean;
  enabled: boolean;
  scopes: string[];
  denied?: boolean;
  lastTest?: '' | 'ok' | 'denied' | 'error';
  lastTestSeq?: number;
  dispatch: (
    action: 'test' | 'set' | 'open-settings' | 'sync',
    params?: Record<string, string>,
  ) => void;
}

declare global {
  interface Window {
    __TODAY_MAC_NOTIFY__?: MacNativeNotifyBridge;
  }
}

let macSyncTimer: number | null = null;

/**
 * Debounces host tray refresh notifications when embedded inside the Mac app.
 */
export function notifyMacHostDataChanged() {
  if (typeof window === 'undefined') return;
  const dispatch = window.__TODAY_MAC_NOTIFY__?.dispatch;
  if (typeof dispatch !== 'function') return;
  if (macSyncTimer !== null) window.clearTimeout(macSyncTimer);
  macSyncTimer = window.setTimeout(() => {
    macSyncTimer = null;
    try {
      window.__TODAY_MAC_NOTIFY__?.dispatch?.('sync');
    } catch {
      // Non-fatal if host bridge is temporarily unavailable.
    }
  }, 120);
}

const DEFAULT_MAC_SCOPES = ['reminder', 'overdue', 'device'];

const SCOPE_OPTIONS = [
  { id: 'reminder', get label() { return translate('push.scopeReminder'); } },
  { id: 'overdue', get label() { return translate('push.scopeOverdue'); } },
  { id: 'device', get label() { return translate('push.scopeDevice'); } },
];

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function bufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i] ?? 0);
  return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256ShortHex(text: string): Promise<string> {
  if (!crypto?.subtle) return '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const bytes = new Uint8Array(digest);
  return Array.from(bytes.slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function waitForSwRegistration(timeoutMs = 2000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing?.active) return existing;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(existing ?? null), timeoutMs);
    navigator.serviceWorker.ready
      .then((reg) => {
        window.clearTimeout(timer);
        resolve(reg);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(null);
      });
  });
}

function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(ua)) return translate('push.browserMac');
  if (/Windows/i.test(ua)) return translate('push.browserWin');
  return translate('push.browserCurrent');
}

function isIOSSafariNonStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIOS && !standalone;
}

export function PushSettings() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [macNotify, setMacNotify] = useState<MacNativeNotifyBridge | null>(() =>
    typeof window !== 'undefined' ? (window.__TODAY_MAC_NOTIFY__ ?? null) : null,
  );
  const lastTestSeqRef = useRef<number>(macNotify?.lastTestSeq ?? 0);
  const testTimerRef = useRef<number | null>(null);
  const isMacNative = Boolean(macNotify?.supported);

  const [iosNeedsInstall] = useState(() => isIOSSafariNonStandalone());
  const [supported] = useState(
    () =>
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window,
  );
  const [localHash, setLocalHash] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<MacNativeNotifyBridge>).detail;
      const next = detail ?? window.__TODAY_MAC_NOTIFY__ ?? null;
      setMacNotify(next ? { ...next, scopes: [...(next.scopes ?? [])] } : null);
      const seq = next?.lastTestSeq ?? 0;
      if (seq > lastTestSeqRef.current) {
        lastTestSeqRef.current = seq;
        if (testTimerRef.current !== null) {
          window.clearTimeout(testTimerRef.current);
          testTimerRef.current = null;
        }
        setTesting(false);
        if (next?.lastTest === 'ok') {
          toast.success(t('push.macTestSentToast'));
        } else if (next?.lastTest === 'denied') {
          toast.error(t('push.macDeniedToast'));
        } else if (next?.lastTest === 'error') {
          toast.error(t('push.macTestErrToast'));
        }
      }
    };
    window.addEventListener('today:mac-notify-state', onState);
    return () => {
      window.removeEventListener('today:mac-notify-state', onState);
      if (testTimerRef.current !== null) {
        window.clearTimeout(testTimerRef.current);
        testTimerRef.current = null;
      }
    };
  }, [t]);

  const config = useQuery({
    queryKey: keys.pushConfig,
    queryFn: api.pushConfig,
    enabled: supported && !isMacNative,
  });
  const subs = useQuery({
    queryKey: keys.pushSubs,
    queryFn: api.pushSubscriptions,
    enabled: supported && !isMacNative,
  });
  const settingsQuery = useQuery({
    queryKey: keys.settings,
    queryFn: api.settings,
    enabled: !isMacNative,
  });
  const badgeMode: 'today' | 'today_inbox' =
    settingsQuery.data?.settings?.['badge_mode'] === 'today_inbox' ? 'today_inbox' : 'today';

  const handleBadgeMode = async (next: 'today' | 'today_inbox') => {
    if (next === badgeMode) return;
    const prev = settingsQuery.data;
    if (prev) {
      client.setQueryData(keys.settings, {
        ...prev,
        settings: { ...prev.settings, badge_mode: next },
      });
    }
    try {
      await api.updateSettings({ badge_mode: next });
      await client.invalidateQueries({ queryKey: keys.settings });
      toast.success(t('push.badgeModeSaved'));
    } catch (err) {
      if (prev) client.setQueryData(keys.settings, prev);
      toast.error(formatUserError(err));
    }
  };

  useEffect(() => {
    if (!supported || isMacNative) return;
    let alive = true;
    (async () => {
      const reg = await waitForSwRegistration(2000);
      if (!reg) return;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      const hash = await sha256ShortHex(sub.endpoint);
      if (alive) setLocalHash(hash);
    })();
    return () => {
      alive = false;
    };
  }, [supported, isMacNative]);

  const handleMacTest = () => {
    if (!macNotify || testing) return;
    setTesting(true);
    if (testTimerRef.current !== null) window.clearTimeout(testTimerRef.current);
    testTimerRef.current = window.setTimeout(() => {
      testTimerRef.current = null;
      setTesting(false);
    }, 4000);
    macNotify.dispatch('test');
  };

  const handleMacEnable = () => {
    if (!macNotify) return;
    const nextScopes = macNotify.scopes.length ? macNotify.scopes : DEFAULT_MAC_SCOPES;
    setMacNotify((cur) => (cur ? { ...cur, enabled: true, scopes: nextScopes } : cur));
    macNotify.dispatch('set', { enabled: '1', scopes: nextScopes.join(',') });
  };

  const handleMacDisable = () => {
    if (!macNotify) return;
    setMacNotify((cur) => (cur ? { ...cur, enabled: false } : cur));
    macNotify.dispatch('set', { enabled: '0', scopes: macNotify.scopes.join(',') });
  };

  const toggleMacScope = (scopeId: string) => {
    if (!macNotify) return;
    const nextScopes = macNotify.scopes.includes(scopeId)
      ? macNotify.scopes.filter((s) => s !== scopeId)
      : [...macNotify.scopes, scopeId];
    setMacNotify((cur) => (cur ? { ...cur, scopes: nextScopes } : cur));
    macNotify.dispatch('set', { enabled: '1', scopes: nextScopes.join(',') });
  };

  const list = subs.data ?? [];
  const activeSub = localHash
    ? list.find((s) => s.endpoint_hash === localHash && s.enabled)
    : undefined;

  // CRITICAL iOS rule: call Notification.requestPermission() SYNCHRONOUSLY as the first line
  // inside the click handler before ANY await or fetch.
  const handleEnable = () => {
    const permPromise = Notification.requestPermission();
    setBusy(true);
    void (async () => {
      try {
        const perm = await permPromise;
        if (perm !== 'granted') {
          toast.error(t('push.errPermission'));
          return;
        }
        const cfg = config.data ?? (await api.pushConfig());
        if (!cfg?.supported || !cfg.public_key) {
          toast.error(t('push.errDisabled'));
          return;
        }
        const reg = await waitForSwRegistration(5000);
        if (!reg) {
          toast.error(t('push.errSw'));
          return;
        }
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.public_key),
        });
        const json = sub.toJSON();
        const p256dh = json.keys?.p256dh || bufferToBase64Url(sub.getKey('p256dh'));
        const auth = json.keys?.auth || bufferToBase64Url(sub.getKey('auth'));
        if (!p256dh || !auth) {
          toast.error(t('push.errKey'));
          return;
        }
        const saved = await api.savePushSubscription({
          endpoint: sub.endpoint,
          keys: { p256dh, auth },
          device_name: guessDeviceName(),
          scopes: ['reminder', 'overdue'],
        });
        const hash = saved.endpoint_hash || (await sha256ShortHex(sub.endpoint));
        setLocalHash(hash);
        // Optimistic update so the UI flips to enabled immediately with zero lag.
        client.setQueryData<PushSubscriptionRecord[]>(keys.pushSubs, (prev = []) => {
          const rest = prev.filter((item) => item.id !== saved.id);
          return [saved, ...rest];
        });
        toast.success(t('push.enabledToast'));
      } catch (err) {
        toast.error(formatUserError(err));
      } finally {
        setBusy(false);
      }
    })();
  };

  const handleDisable = async () => {
    if (!activeSub || busy) return;
    setBusy(true);
    try {
      const reg = await waitForSwRegistration(2000);
      const sub = await reg?.pushManager.getSubscription();
      if (sub) await sub.unsubscribe().catch(() => {});
      await api.deletePushSubscription(activeSub.id);
      client.setQueryData<PushSubscriptionRecord[]>(keys.pushSubs, (prev = []) =>
        prev.filter((item) => item.id !== activeSub.id),
      );
      setLocalHash('');
      toast.success(t('push.disabledToast'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      await api.testPush(activeSub?.endpoint_hash || localHash || undefined);
      toast.success(t('push.testSentToast'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setTesting(false);
    }
  };

  const toggleScope = async (scopeId: string) => {
    if (!activeSub) return;
    const nextScopes = activeSub.scopes.includes(scopeId)
      ? activeSub.scopes.filter((s) => s !== scopeId)
      : [...activeSub.scopes, scopeId];
    client.setQueryData<PushSubscriptionRecord[]>(keys.pushSubs, (prev = []) =>
      prev.map((item) => (item.id === activeSub.id ? { ...item, scopes: nextScopes } : item)),
    );
    try {
      const updated = await api.updatePushSubscription(activeSub.id, { scopes: nextScopes });
      client.setQueryData<PushSubscriptionRecord[]>(keys.pushSubs, (prev = []) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      void client.invalidateQueries({ queryKey: keys.pushSubs });
      toast.error(formatUserError(err));
    }
  };

  return (
    <section
      id="push"
      className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
    >
      <h2 className="section-title flex items-center gap-2 px-1">
        <Bell className="size-3.5" />
        {t('push.heading')}
      </h2>
      <Panel className="space-y-3 p-3.5">
        {isMacNative && macNotify ? (
          macNotify.enabled ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex size-2 rounded-full bg-[var(--success)]" />
                  <span className="text-[13px] font-semibold text-[var(--fg)]">
                    {t('push.enabledHeading')}
                  </span>
                  <span className="text-[11.5px] text-[var(--muted)]">
                    {t('push.macNativeBadge')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={handleMacTest} disabled={testing}>
                    <Send className="size-3.5" />
                    {testing ? t('common.sending') : t('push.sendTest')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleMacDisable}>
                    <BellOff className="size-3.5" />
                    {t('push.disable')}
                  </Button>
                </div>
              </div>

              {macNotify.denied && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--warn)_28%,transparent)] bg-[var(--warning-soft)] px-2.5 py-2 text-[12px] text-[var(--warn)]">
                  <span>{t('push.macDeniedHint')}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => macNotify.dispatch('open-settings')}
                  >
                    <ExternalLink className="size-3" />
                    {t('push.macOpenSystemSettings')}
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line-2)] pt-2.5">
                <span className="mr-1 text-[11.5px] text-[var(--muted)]">
                  {t('push.scopeLabel')}
                </span>
                {SCOPE_OPTIONS.map((scope) => {
                  const on = macNotify.scopes.includes(scope.id);
                  return (
                    <button
                      key={scope.id}
                      type="button"
                      onClick={() => toggleMacScope(scope.id)}
                      className={cn(
                        'rounded-[5px] border px-2.5 py-1 text-[12px] font-medium transition-colors',
                        on
                          ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--fg-2)]',
                      )}
                    >
                      {scope.label}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex size-2 rounded-full bg-[var(--muted)]/50" />
                  <p className="text-[13px] font-medium text-[var(--fg)]">{t('push.notEnabled')}</p>
                </div>
                <p className="pl-4 text-[12px] text-[var(--muted)]">{t('push.macDisabledDesc')}</p>
              </div>
              <Button size="sm" onClick={handleMacEnable}>
                <Bell className="size-3.5" />
                {t('push.enable')}
              </Button>
            </div>
          )
        ) : iosNeedsInstall ? (
          <div className="space-y-1 text-[12.5px] text-[var(--fg-2)]">
            <p className="font-medium text-[var(--fg)]">{t('push.iosInstallTitle')}</p>
            <p className="text-[12px] text-[var(--muted)]">{t('push.iosInstallDesc')}</p>
          </div>
        ) : !supported ? (
          <p className="text-[12.5px] text-[var(--muted)]">{t('push.unsupported')}</p>
        ) : supported && ((config.isPending && !config.data) || (subs.isPending && !subs.data)) ? (
          <div
            className="flex items-center justify-between gap-3"
            role="status"
            aria-label={t('push.loadingAria')}
          >
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-28 rounded-full" />
              <Skeleton className="h-2.5 w-48 rounded-full" />
            </div>
            <Skeleton className="h-8 w-24 rounded-[var(--radius-control)]" />
          </div>
        ) : activeSub ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-2 rounded-full bg-[var(--success)]" />
                <span className="text-[13px] font-semibold text-[var(--fg)]">
                  {t('push.enabledHeading')}
                </span>
                <span className="text-[11.5px] text-[var(--muted)]">{activeSub.device_name}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => void handleTest()} disabled={testing}>
                  <Send className="size-3.5" />
                  {testing ? t('common.sending') : t('push.sendTest')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleDisable()}
                >
                  <BellOff className="size-3.5" />
                  {t('push.disable')}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line-2)] pt-2.5">
              <span className="mr-1 text-[11.5px] text-[var(--muted)]">
                {t('push.scopeLabel')}
              </span>
              {SCOPE_OPTIONS.map((scope) => {
                const on = activeSub.scopes.includes(scope.id);
                return (
                  <button
                    key={scope.id}
                    type="button"
                    onClick={() => void toggleScope(scope.id)}
                    className={cn(
                      'rounded-[5px] border px-2.5 py-1 text-[12px] font-medium transition-colors',
                      on
                        ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--fg-2)]',
                    )}
                  >
                    {scope.label}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="inline-flex size-2 rounded-full bg-[var(--muted)]/50" />
              <p className="text-[13px] font-medium text-[var(--fg)]">{t('push.notEnabled')}</p>
            </div>
            <Button
              size="sm"
              disabled={busy || config.data?.supported === false}
              onClick={handleEnable}
            >
              <Bell className="size-3.5" />
              {busy ? t('push.enabling') : t('push.enable')}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line-2)] pt-2.5">
          <span className="text-[12px] text-[var(--muted)]">{t('push.badgeModeLabel')}</span>
          <SegmentedTabs<'today' | 'today_inbox'>
            ariaLabel={t('push.badgeModeLabel')}
            value={badgeMode}
            onChange={(next) => void handleBadgeMode(next)}
            options={[
              { value: 'today', label: t('push.badgeModeToday') },
              { value: 'today_inbox', label: t('push.badgeModeTodayInbox') },
            ]}
          />
        </div>
      </Panel>
    </section>
  );
}
