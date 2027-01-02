import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Copy,
  Database,
  Download,
  ExternalLink,
  KeyRound,
  LogOut,
  MoreHorizontal,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Users,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LanguageMode } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { useI18n, type TranslateFn } from '@/lib/i18n';
import { useMobileChrome } from '@/lib/mobileChrome';
import { isIosStandalonePwa } from '@/lib/pwa';
import {
  keys,
  useAccount,
  useDevices,
  useLogout,
  useLogoutAll,
  useSettings,
} from '@/lib/queries';
import { Panel } from '@/components/ui/panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Input } from '@/components/ui/input';
import { TimePicker } from '@/components/TimePicker';
import { CardListSkeleton, SettingsSectionSkeleton, Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { Collapsible } from '@/components/ui/collapsible';
import { PushSettings } from '@/components/PushSettings';
import { QuickCaptureSettings } from '@/components/QuickCaptureSettings';
import { AdminUsersPanel } from '@/components/AdminUsersPanel';
import { DeviceThemePicker } from '@/components/DeviceThemePicker';
import { AppearanceSegmentedControl } from '@/components/StylePicker';
import { Toggle } from '@/components/Toggle';
import { useConfirm } from '@/components/Confirm';
import { useTheme } from '@/lib/theme';
import { useIsMobile } from '@/lib/useIsMobile';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type SettingsTab = 'general' | 'weather' | 'devices' | 'users' | 'security';

const HASH_TO_TAB: Record<string, SettingsTab> = {
  general: 'general',
  weather: 'weather',
  push: 'weather',
  install: 'weather',
  'board-theme': 'devices',
  devices: 'devices',
  users: 'users',
  invites: 'users',
  security: 'security',
  update: 'security',
};

const DEFAULT_ZONES = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'UTC',
];

const LEAD_PRESET_VALUES = ['0', '5', '10', '15', '30'] as const;

function formatBytes(n?: number) {
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function formatCheckedAt(raw: string | undefined, t: TranslateFn) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return sameDay ? t('settings.todayTime', { time: hm }) : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

function tabFromHash(hash: string): SettingsTab {
  const key = hash.replace(/^#/, '').trim();
  return HASH_TO_TAB[key] ?? 'general';
}

function InstallAppCard() {
  const { t } = useI18n();
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true),
  );
  const isIOS =
    typeof navigator !== 'undefined' &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const res = await deferred.userChoice;
    if (res.outcome === 'accepted') {
      toast.success(t('settings.installStarted'));
    }
    setDeferred(null);
  };

  if (installed) return null;

  return (
    <section
      id="install"
      className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
    >
      <h2 className="section-title flex items-center gap-2 px-1">
        <Download className="size-3.5" />
        {t('settings.installTitle')}
      </h2>
      <Panel className="flex flex-wrap items-center justify-between gap-3 p-3.5">
        {deferred ? (
          <>
            <p className="text-[13px] font-medium text-[var(--fg)]">{t('settings.installLocal')}</p>
            <Button size="sm" className="h-8" onClick={() => void install()}>
              <Download className="size-3.5" />
              {t('settings.installOneClick')}
            </Button>
          </>
        ) : isIOS ? (
          <div className="space-y-1">
            <p className="text-[13px] font-medium text-[var(--fg)]">
              {t('settings.installIosTitle')}
            </p>
            <p className="text-[12px] text-[var(--muted)]">{t('settings.installIosDesc')}</p>
          </div>
        ) : (
          <p className="text-[12px] text-[var(--muted)]">{t('settings.installHint')}</p>
        )}
      </Panel>
    </section>
  );
}

type PairDeviceResult = Awaited<ReturnType<typeof api.pairDevice>>;

const BOARD_TOKEN_RE = /(Today-XXXX|http:\/\/192\.168\.4\.1|2\.4 GHz|\bKEY\b)/g;

function renderHotspotText(text: string) {
  return text.split(BOARD_TOKEN_RE).map((part, i) =>
    part === 'Today-XXXX' ||
    part === 'http://192.168.4.1' ||
    part === '2.4 GHz' ||
    part === 'KEY' ? (
      <code
        key={i}
        className="rounded-[4px] bg-[var(--surface-2)] px-1 py-0.5 font-mono text-[11px] text-[var(--fg)]"
      >
        {part}
      </code>
    ) : (
      part
    ),
  );
}

function isUnreachableBoardServer(rawUrl: string): boolean {
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/i.test(rawUrl)) {
    return true;
  }
  if (typeof window === 'undefined') return false;
  const pageHost = window.location.hostname.toLowerCase();
  const isPageLoopback = pageHost === 'localhost' || pageHost === '127.0.0.1' || pageHost === '::1';
  if (!isPageLoopback) return false;
  try {
    const parsed = new URL(rawUrl);
    const h = parsed.hostname;
    const isBridgeIp =
      /^192\.168\.215\.\d{1,3}$/.test(h) || /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h);
    const portMismatch = Boolean(window.location.port) && parsed.port !== window.location.port;
    return isBridgeIp || portMismatch;
  } catch {
    return false;
  }
}

function DevicePairDialog({
  open,
  onOpenChange,
  initialResult,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialResult: PairDeviceResult | null;
  onCreated: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PairDeviceResult | null>(initialResult);
  const [copiedKey, setCopiedKey] = useState('');

  useEffect(() => {
    if (open) {
      setResult(initialResult);
      setError('');
      setCopiedKey('');
      if (!initialResult) {
        setName('');
        setDeviceId('');
      }
    }
  }, [open, initialResult]);

  async function copyField(key: string, value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(t('settings.copiedField', { label }));
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? '' : curr));
      }, 2000);
    } catch {
      toast.error(t('settings.copyFieldErr', { label }));
    }
  }

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.pairDevice({
        id: deviceId.trim() || undefined,
        name: trimmedName,
      });
      setResult(res);
      onCreated();
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      setBusy(false);
    }
  }

  const serverUrl =
    result?.server_url?.trim() || (typeof window !== 'undefined' ? window.location.origin : '');
  const isUnreachableServer = isUnreachableBoardServer(serverUrl);
  const serialCmd = result?.lines?.length ? result.lines.join('\n') : '';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-[460px]">
        {!result ? (
          <form onSubmit={(e) => void submitCreate(e)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('settings.addDeviceTitle')}</DialogTitle>
              <DialogDescription>{t('settings.addDeviceDesc')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="pair-device-name"
                  className="text-[12.5px] font-medium text-[var(--fg)]"
                >
                  {t('settings.deviceName')}
                </label>
                <Input
                  id="pair-device-name"
                  aria-label={t('settings.deviceName')}
                  placeholder={t('settings.deviceNamePlaceholder')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  disabled={busy}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="pair-device-id"
                  className="text-[12.5px] font-medium text-[var(--fg)]"
                >
                  {t('settings.deviceIdOptional')}
                </label>
                <Input
                  id="pair-device-id"
                  aria-label={t('settings.deviceIdAria')}
                  placeholder={t('settings.deviceIdPlaceholder')}
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  maxLength={40}
                  disabled={busy}
                  className="font-mono"
                />
              </div>
              {error && <InlineAlert variant="inline">{error}</InlineAlert>}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {busy ? t('common.generating') : t('settings.generateCreds')}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('settings.credsTitle')}</DialogTitle>
              <DialogDescription>{t('settings.credsDesc')}</DialogDescription>
            </DialogHeader>

            <div className="space-y-2.5">
              {[
                { key: 'server_url', label: t('settings.serverUrl'), value: serverUrl },
                { key: 'id', label: t('settings.deviceIdAria'), value: result.device.id },
                { key: 'token', label: t('settings.deviceToken'), value: result.token ?? '' },
              ].map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--card-2)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[11px] font-medium text-[var(--muted)]">{row.label}</div>
                    <div className="truncate font-mono text-[12.5px] font-medium text-[var(--fg)] select-all">
                      {row.value || t('settings.notReturned')}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 px-2 text-[11.5px] md:h-7"
                    disabled={!row.value}
                    aria-label={t('settings.copyLabelAria', { label: row.label })}
                    onClick={() => void copyField(row.key, row.value, row.label)}
                  >
                    {copiedKey === row.key ? (
                      <Check className="size-3.5 text-[var(--success)]" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    {t('common.copy')}
                  </Button>
                </div>
              ))}
            </div>

            {isUnreachableServer && (
              <InlineAlert
                variant="inline"
                className="items-start rounded-[8px] border border-[color-mix(in_srgb,var(--warn)_28%,transparent)] bg-[var(--warning-soft)] px-2.5 py-2 leading-relaxed text-[var(--warn)]"
              >
                {t('settings.loopbackWarn')}
              </InlineAlert>
            )}

            <ol className="space-y-1.5 text-[12px] leading-relaxed text-[var(--fg-2)]">
              {[
                t('settings.hotspotStep1'),
                t('settings.hotspotStep2'),
                t('settings.hotspotStep3'),
              ].map((step, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] font-mono text-[10.5px] font-semibold text-[var(--fg-2)] tabular-nums">
                    {idx + 1}
                  </span>
                  <span className="min-w-0 flex-1">{renderHotspotText(step)}</span>
                </li>
              ))}
            </ol>

            <p className="text-[11.5px] text-[var(--muted)]">{t('settings.pairPathNote')}</p>

            {serialCmd && (
              <details className="rounded-[10px] border border-[var(--line)] bg-[var(--card-2)] px-3 py-2 text-[12px]">
                <summary className="cursor-pointer font-medium text-[var(--fg-2)] select-none">
                  {t('settings.serialCmd')}
                </summary>
                <div className="mt-2 space-y-2">
                  <pre className="overflow-x-auto rounded-[6px] border border-[var(--line)] bg-[var(--surface)] p-2 font-mono text-[11px] leading-relaxed text-[var(--fg)]">
                    {serialCmd}
                  </pre>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[11.5px] md:h-7"
                    onClick={() => void copyField('serial', serialCmd, t('settings.serialCmd'))}
                  >
                    {copiedKey === 'serial' ? (
                      <Check className="size-3.5 text-[var(--success)]" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    {t('settings.copyCmd')}
                  </Button>
                </div>
              </details>
            )}

            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                {t('common.done')}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function sectionFromHash(rawHash: string): SettingsTab | null {
  const hash = rawHash.replace(/^#/, '').trim();
  if (!hash) return null;
  return HASH_TO_TAB[hash] ?? null;
}

const TOP_LEVEL_SECTION_HASHES = new Set([
  'general',
  'weather',
  'devices',
  'users',
  'security',
]);

const TRASH_KEEP_PRESETS = ['3', '7', '14', '30', '90'];

function buildTrashKeepOptions(raw?: string): { value: string; options: string[] } {
  const trimmed = (raw ?? '').trim();
  const parsed = Number.parseInt(trimmed, 10);
  const value = Number.isInteger(parsed) && parsed >= 1 && parsed <= 365 ? String(parsed) : '14';
  const options = TRASH_KEEP_PRESETS.includes(value)
    ? TRASH_KEEP_PRESETS
    : [...TRASH_KEEP_PRESETS, value].sort((a, b) => Number(a) - Number(b));
  return { value, options };
}

function getSectionLabel(tab: SettingsTab, isAdmin: boolean, t: TranslateFn): string {
  switch (tab) {
    case 'general':
      return t('settings.secGeneral');
    case 'weather':
      return t('settings.secWeather');
    case 'devices':
      return t('settings.secDevices');
    case 'users':
      return t('settings.secUsers');
    case 'security':
      return isAdmin ? t('settings.secBackupSecurity') : t('settings.secAccountSecurity');
  }
}

export default function SettingsPage() {
  const { t, mode: langMode, setLanguage } = useI18n();
  const client = useQueryClient();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const { hasProvider: hasMobileChrome, setSubpage: setMobileSubpage } = useMobileChrome();
  const { mode } = useTheme();
  const accountQuery = useAccount();
  const isAdmin = accountQuery.data?.is_admin === true;
  const settingsQuery = useSettings();
  const devicesQuery = useDevices();
  const backupsQuery = useQuery({
    queryKey: ['backups'],
    queryFn: (): ReturnType<typeof api.backups> =>
      api.backups().catch(() => ({ backups: [], last_local: '' })),
    enabled: isAdmin,
    retry: false,
  });
  const logout = useLogout();
  const logoutAll = useLogoutAll();

  const [activeTab, setActiveTab] = useState<SettingsTab>(() =>
    typeof window !== 'undefined' ? tabFromHash(window.location.hash) : 'general',
  );
  const [mobileSection, setMobileSection] = useState<SettingsTab | null>(() =>
    typeof window !== 'undefined' ? sectionFromHash(window.location.hash) : null,
  );
  const [logsOpen, setLogsOpen] = useState(false);
  const adminLogsQuery = useQuery({
    queryKey: ['admin-logs', 200],
    queryFn: () => api.adminLogs(200),
    enabled: isAdmin && ((isMobile ? mobileSection : activeTab) === 'security' || logsOpen),
    retry: false,
  });

  // Sync activeTab & mobileSection when URL hash changes (e.g., from TodayPage bento tiles or back button)
  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash.replace(/^#/, '').trim();
      if (!hash) {
        setMobileSection(null);
        return;
      }
      const mapped = HASH_TO_TAB[hash];
      if (mapped) {
        setActiveTab(mapped);
        setMobileSection(mapped);
      }
      const mobileViewport =
        typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;
      if (mobileViewport && TOP_LEVEL_SECTION_HASHES.has(hash)) {
        window.scrollTo?.({ top: 0, behavior: 'auto' });
        return;
      }
      window.requestAnimationFrame(() => {
        const el = document.getElementById(hash);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    window.addEventListener('popstate', syncHash);
    return () => {
      window.removeEventListener('hashchange', syncHash);
      window.removeEventListener('popstate', syncHash);
    };
  }, []);

  const s = settingsQuery.data?.settings ?? {};
  const zones = settingsQuery.data?.zones?.length ? settingsQuery.data.zones : DEFAULT_ZONES;
  const devices = devicesQuery.data?.devices ?? [];
  const backups = backupsQuery.data?.backups ?? [];

  const serverCity = s['weather_city'] ?? '';
  const serverNightStart = s['night_start'] || '23:00';
  const serverNightEnd = s['night_end'] || '07:00';
  const serverAlarmLead = s['alarm_lead_minutes'] ?? '0';
  const serverSoundVolume = s['sound_volume'] || '60';
  const nightOff = s['night_off'] === 'true' || s['night_off'] === '1';

  // Weather drafts
  const [cityDraft, setCityDraft] = useState(serverCity);
  const [amapKey, setAmapKey] = useState('');
  const [weatherApiKey, setWeatherApiKey] = useState('');
  const [savingKey, setSavingKey] = useState('');

  // Device drafts
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deviceBusyId, setDeviceBusyId] = useState('');
  const [pairDialogOpen, setPairDialogOpen] = useState(false);
  const [pairResult, setPairResult] = useState<PairDeviceResult | null>(null);
  const [nightStart, setNightStart] = useState(serverNightStart);
  const [nightEnd, setNightEnd] = useState(serverNightEnd);
  const [soundVolume, setSoundVolume] = useState(serverSoundVolume);
  const volumeTimerRef = useRef<number | null>(null);

  const leadPresets = LEAD_PRESET_VALUES.map((value) => ({
    value,
    label: value === '0' ? t('settings.leadOff') : t('settings.leadMin', { minutes: value }),
  }));
  const leadOptions = leadPresets.some((o) => o.value === serverAlarmLead)
    ? leadPresets
    : [
        ...leadPresets,
        { value: serverAlarmLead, label: t('settings.leadMin', { minutes: serverAlarmLead }) },
      ];

  useEffect(() => {
    setCityDraft(serverCity);
  }, [serverCity]);

  useEffect(() => {
    setNightStart(serverNightStart);
  }, [serverNightStart]);

  useEffect(() => {
    setNightEnd(serverNightEnd);
  }, [serverNightEnd]);

  useEffect(() => {
    setSoundVolume(serverSoundVolume);
  }, [serverSoundVolume]);

  useEffect(
    () => () => {
      if (volumeTimerRef.current !== null) window.clearTimeout(volumeTimerRef.current);
    },
    [],
  );

  // Security drafts
  const [displayNameDraft, setDisplayNameDraft] = useState('');
  const [displayNameBusy, setDisplayNameBusy] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);

  useEffect(() => {
    setDisplayNameDraft(accountQuery.data?.display_name ?? '');
  }, [accountQuery.data?.display_name]);

  const saveDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayNameDraft.trim();
    if (!trimmed || displayNameBusy) return;
    setDisplayNameBusy(true);
    try {
      await api.updateAccount({ display_name: trimmed });
      await client.invalidateQueries({ queryKey: keys.account });
      toast.success(t('settings.nicknameUpdated'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setDisplayNameBusy(false);
    }
  };
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [copiedUpgradeCmd, setCopiedUpgradeCmd] = useState(false);
  const updateQuery = useQuery({
    queryKey: ['update-status'],
    queryFn: () => api.updateStatus(),
    enabled: isAdmin,
  });

  useEffect(() => {
    if (accountQuery.data && !accountQuery.data.is_admin && activeTab === 'users') {
      setActiveTab('general');
      setMobileSection((cur) => (cur === 'users' ? null : cur));
    }
  }, [accountQuery.data, activeTab]);

  const patchSetting = async (diff: Record<string, string>, successMsg = t('common.saved')) => {
    const changedKeys = Object.keys(diff);
    setSavingKey(changedKeys[0] ?? 'all');
    try {
      await api.updateSettings(diff);
      const invalidations: Promise<unknown>[] = [
        client.invalidateQueries({ queryKey: keys.settings }),
      ];
      if (
        changedKeys.some(
          (k) => k.startsWith('weather_') || k === 'amap_weather_key' || k === 'timezone',
        )
      ) {
        invalidations.push(client.invalidateQueries({ queryKey: keys.weather }));
        invalidations.push(client.invalidateQueries({ queryKey: keys.today }));
      }
      if (changedKeys.includes('trash_keep_days')) {
        invalidations.push(client.invalidateQueries({ queryKey: ['trash'] }));
      }
      await Promise.all(invalidations);
      toast.success(successMsg);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setSavingKey('');
    }
  };

  const scheduleVolumeSave = (value: string) => {
    setSoundVolume(value);
    if (volumeTimerRef.current !== null) window.clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = window.setTimeout(() => {
      volumeTimerRef.current = null;
      void patchSetting({ sound_volume: value });
    }, 300);
  };

  const saveNightTimesIfChanged = (startVal: string, endVal: string) => {
    const nextStart = startVal || '23:00';
    const nextEnd = endVal || '07:00';
    if (nextStart === serverNightStart && nextEnd === serverNightEnd) return;
    void patchSetting({ night_start: nextStart, night_end: nextEnd });
  };

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (next !== again) {
      toast.error(t('settings.pwMismatch'));
      return;
    }
    setPwdBusy(true);
    try {
      await api.setPassword(current, next);
      setCurrent('');
      setNext('');
      setAgain('');
      toast.success(t('settings.pwChanged'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setPwdBusy(false);
    }
  }

  async function runDeviceAction(id: string, job: () => Promise<unknown>, okMsg: string) {
    setDeviceBusyId(id);
    try {
      await job();
      await client.invalidateQueries({ queryKey: keys.devices });
      toast.success(okMsg);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setDeviceBusyId('');
    }
  }

  async function runCheckUpdate() {
    setUpdateBusy(true);
    try {
      const nextStatus = await api.checkUpdate();
      client.setQueryData(['update-status'], nextStatus);
      if (nextStatus.error) {
        toast.error(nextStatus.error);
      } else {
        toast.success(
          nextStatus.has_update
            ? t('settings.updateFound', { version: nextStatus.latest })
            : t('settings.updateLatest'),
        );
      }
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setUpdateBusy(false);
    }
  }

  async function copyUpgradeCmd() {
    const cmd = 'docker compose pull && docker compose up -d';
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedUpgradeCmd(true);
      toast.success(t('settings.upgradeCmdCopied'));
      setTimeout(() => setCopiedUpgradeCmd(false), 2000);
    } catch {
      toast.error(t('settings.upgradeCmdCopyErr'));
    }
  }

  async function runBackupNow() {
    setBackupBusy(true);
    try {
      await api.createBackup();
      await client.invalidateQueries({ queryKey: ['backups'] });
      toast.success(t('settings.backupCreated'));
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBackupBusy(false);
    }
  }

  const handleTabChange = (tab: SettingsTab) => {
    setActiveTab(tab);
    setMobileSection(tab);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState(null, '', `#${tab}`);
    }
  };

  const indexScrollRef = useRef(0);
  const restoreIndexScrollRef = useRef(false);

  const openMobileSection = (tab: SettingsTab) => {
    if (typeof window !== 'undefined') {
      indexScrollRef.current = window.scrollY;
    }
    setActiveTab(tab);
    setMobileSection(tab);
    if (typeof window !== 'undefined') {
      if (isIosStandalonePwa()) {
        window.history?.replaceState?.(null, '', `#${tab}`);
      } else {
        window.history?.pushState?.(null, '', `#${tab}`);
      }
    }
    window.scrollTo?.({ top: 0, behavior: 'auto' });
  };

  const goBackToMobileIndex = useCallback(() => {
    restoreIndexScrollRef.current = true;
    setMobileSection(null);
    if (typeof window !== 'undefined' && window.history?.replaceState && window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
  }, []);

  useLayoutEffect(() => {
    if (!hasMobileChrome) return;
    if (!isMobile || mobileSection === null) {
      setMobileSubpage(null);
      if (restoreIndexScrollRef.current) {
        restoreIndexScrollRef.current = false;
        window.scrollTo?.({ top: indexScrollRef.current, behavior: 'auto' });
      }
      return;
    }
    setMobileSubpage({
      title: getSectionLabel(mobileSection, isAdmin, t),
      backLabel: t('nav.settings'),
      onBack: goBackToMobileIndex,
      hideBottomBar: true,
    });
    return () => {
      setMobileSubpage(null);
    };
  }, [hasMobileChrome, isMobile, mobileSection, isAdmin, goBackToMobileIndex, setMobileSubpage, t]);

  const currentSection: SettingsTab | null = isMobile ? mobileSection : activeTab;
  const sectionLabel = (tab: SettingsTab) => getSectionLabel(tab, isAdmin, t);

  const accountName =
    accountQuery.data?.display_name ||
    accountQuery.data?.username ||
    t('settings.currentAccountFallback');
  const accountInitial = accountName.trim().slice(0, 1).toUpperCase() || 'T';
  const appearanceLabel =
    mode === 'dark'
      ? t('common.themeDark')
      : mode === 'light'
        ? t('common.themeLight')
        : t('common.themeSystem');
  const weatherLabel = serverCity || t('settings.notConfigured');
  const deviceCountLabel = devicesQuery.data ? t('common.unitsCount', { count: devices.length }) : '';
  const versionLabel = isAdmin && updateQuery.data?.version ? `v${updateQuery.data.version}` : '';

  if (isMobile && mobileSection === null) {
    return (
      <div className="space-y-4">
        <Panel>
          <button
            type="button"
            onClick={() => openMobileSection('security')}
            className="flex min-h-16 w-full items-center gap-3 px-3.5 py-3 text-left transition-colors active:bg-[var(--surface-2)]"
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[16px] font-bold text-[var(--accent)]">
              {accountInitial}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[15px] font-semibold text-[var(--fg)]">
                  {accountName}
                </span>
                {accountQuery.data && (
                  <Badge variant={isAdmin ? 'accent' : 'subtle'}>
                    {isAdmin ? t('common.admin') : t('common.member')}
                  </Badge>
                )}
              </span>
              {accountQuery.data?.username && (
                <span className="block truncate font-mono text-[12px] text-[var(--muted)]">
                  @{accountQuery.data.username}
                </span>
              )}
            </span>
            <ChevronRight className="size-4 shrink-0 text-[var(--muted)]" />
          </button>
        </Panel>

        <Panel className="divide-y divide-[var(--line-2)]">
          {[
            {
              key: 'general' as const,
              label: t('settings.secGeneral'),
              icon: Palette,
              meta: appearanceLabel,
            },
            {
              key: 'weather' as const,
              label: t('settings.secWeather'),
              icon: CloudSun,
              meta: weatherLabel,
            },
            {
              key: 'devices' as const,
              label: t('settings.secDevices'),
              icon: Smartphone,
              meta: deviceCountLabel,
            },
          ].map(({ key, label, icon: Icon, meta }) => (
            <button
              key={key}
              type="button"
              onClick={() => openMobileSection(key)}
              className="flex min-h-12 w-full items-center gap-3 px-3.5 text-left transition-colors active:bg-[var(--surface-2)]"
            >
              <Icon className="size-[18px] shrink-0 text-[var(--accent)]" />
              <span className="flex-1 text-[14.5px] font-medium text-[var(--fg)]">{label}</span>
              {meta && (
                <span className="max-w-[120px] truncate text-[12.5px] text-[var(--muted)] tabular-nums">
                  {meta}
                </span>
              )}
              <ChevronRight className="size-4 shrink-0 text-[var(--muted)]" />
            </button>
          ))}
        </Panel>

        {isAdmin && (
          <Panel>
            <button
              type="button"
              onClick={() => openMobileSection('users')}
              className="flex min-h-12 w-full items-center gap-3 px-3.5 text-left transition-colors active:bg-[var(--surface-2)]"
            >
              <Users className="size-[18px] shrink-0 text-[var(--accent)]" />
              <span className="flex-1 text-[14.5px] font-medium text-[var(--fg)]">
                {t('settings.secUsers')}
              </span>
              <ChevronRight className="size-4 shrink-0 text-[var(--muted)]" />
            </button>
          </Panel>
        )}

        <Panel>
          <button
            type="button"
            onClick={() => openMobileSection('security')}
            className="flex min-h-12 w-full items-center gap-3 px-3.5 text-left transition-colors active:bg-[var(--surface-2)]"
          >
            {isAdmin ? (
              <ShieldCheck className="size-[18px] shrink-0 text-[var(--accent)]" />
            ) : (
              <KeyRound className="size-[18px] shrink-0 text-[var(--accent)]" />
            )}
            <span className="flex-1 text-[14.5px] font-medium text-[var(--fg)]">
              {isAdmin ? t('settings.secBackupSecurity') : t('settings.secAccountSecurity')}
            </span>
            {versionLabel && (
              <span className="font-mono text-[12px] text-[var(--muted)] tabular-nums">
                {versionLabel}
              </span>
            )}
            <ChevronRight className="size-4 shrink-0 text-[var(--muted)]" />
          </button>
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-5">
      {isMobile ? (
        !hasMobileChrome && (
          <header className="grid h-10 w-full grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-[var(--line)] pb-2">
            <button
              type="button"
              onClick={goBackToMobileIndex}
              className="inline-flex h-8 max-w-full justify-self-start items-center gap-0.5 rounded-full border border-[var(--line-2)] bg-[var(--surface)]/92 pl-1.5 pr-3 text-[13.5px] font-medium text-[var(--fg)] shadow-(--shadow-button) transition-[background-color,border-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[var(--line)] active:scale-[0.97] active:bg-[var(--surface-2)]"
            >
              <ChevronLeft className="size-4 shrink-0 text-[var(--fg-2)]" strokeWidth={2.2} />
              <span className="truncate">{t('nav.settings')}</span>
            </button>
            <h1 className="max-w-[52vw] truncate text-center text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--fg)]">
              {currentSection ? sectionLabel(currentSection) : t('nav.settings')}
            </h1>
            <span aria-hidden />
          </header>
        )
      ) : (
        <header className="flex flex-col gap-3 border-b border-[var(--line-strong)] pb-3">
          <h1 className="page-title flex items-center gap-2">
            <SettingsIcon className="size-5 text-[var(--accent)]" />
            {t('nav.settings')}
          </h1>

          <div className="overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <SegmentedTabs
              ariaLabel={t('settings.groupAria')}
              value={activeTab}
              onChange={handleTabChange}
              className="w-auto"
              options={[
                { value: 'general', label: t('settings.secGeneral') },
                { value: 'weather', label: t('settings.secWeather') },
                { value: 'devices', label: t('settings.secDevices') },
                ...(isAdmin ? [{ value: 'users' as const, label: t('settings.secUsers') }] : []),
                {
                  value: 'security',
                  label: isAdmin
                    ? t('settings.secBackupSecurity')
                    : t('settings.secAccountSecurity'),
                },
              ]}
            />
          </div>
        </header>
      )}

      <div key={currentSection ?? 'index'} className="panel-stage space-y-6">
        {settingsQuery.isPending && !settingsQuery.data ? (
          <div className="space-y-4">
            <SettingsSectionSkeleton rows={4} />
            <SettingsSectionSkeleton rows={3} />
          </div>
        ) : (
          <>
            {/* Tab 1: Appearance & General */}
            {currentSection === 'general' && (
              <section
                id="general"
                className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
              >
                <h2 className="section-title hidden items-center gap-2 px-1">
                  <Palette className="size-3.5" />
                  {t('settings.generalCard')}
                </h2>
                <Panel className="divide-y divide-[var(--line-2)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                    <p className="text-[13px] font-medium text-[var(--fg)]">
                      {t('common.appearance')}
                    </p>
                    <AppearanceSegmentedControl />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                    <p className="text-[13px] font-medium text-[var(--fg)]">
                      {t('settings.languageLabel')}
                    </p>
                    <SegmentedTabs
                      ariaLabel={t('common.switchLanguage')}
                      value={langMode}
                      onChange={(nextMode) => setLanguage(nextMode as LanguageMode)}
                      options={[
                        { value: 'system', label: t('common.langSystem') },
                        { value: 'zh', label: t('common.langZh') },
                        { value: 'en', label: 'EN' },
                      ]}
                    />
                  </div>

                  <div className="px-3.5 py-2">
                    <Toggle
                      label={t('settings.colorblind')}
                      checked={s['color_blind'] === 'true' || s['color_blind'] === '1'}
                      onChange={(v) => {
                        document.documentElement.dataset.colorBlind = v ? 'true' : 'false';
                        void patchSetting({ color_blind: v ? 'true' : 'false' });
                      }}
                    />
                  </div>

                  <div className="px-3.5 py-2">
                    <Toggle
                      label={t('settings.autoCarry')}
                      checked={s['auto_carry'] === 'true' || s['auto_carry'] === '1'}
                      onChange={(v) => void patchSetting({ auto_carry: v ? 'true' : 'false' })}
                    />
                  </div>

                  {(() => {
                    const { value: trashKeepDays, options: trashKeepOptions } =
                      buildTrashKeepOptions(s['trash_keep_days']);
                    return (
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2">
                        <p className="shrink-0 text-[13px] font-medium text-[var(--fg)]">
                          {t('settings.trashKeep')}
                        </p>
                        <Select
                          value={trashKeepDays}
                          onValueChange={(v) => void patchSetting({ trash_keep_days: v })}
                        >
                          <SelectTrigger aria-label={t('settings.trashKeep')} className="h-8 w-[120px]">
                            <SelectValue placeholder={`14 ${t('common.dayUnit')}`} />
                          </SelectTrigger>
                          <SelectContent align="end">
                            {trashKeepOptions.map((d) => (
                              <SelectItem key={d} value={d}>
                                {d} {t('common.dayUnit')}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                    <p className="text-[13px] font-medium text-[var(--fg)]">
                      {t('settings.timezone')}
                    </p>
                    <Select
                      value={s['timezone'] || 'Asia/Shanghai'}
                      onValueChange={(v) => void patchSetting({ timezone: v })}
                    >
                      <SelectTrigger aria-label={t('settings.timezone')} className="h-8 min-w-[168px]">
                        <SelectValue placeholder={t('settings.selectTimezone')} />
                      </SelectTrigger>
                      <SelectContent align="end" className="max-h-64">
                        {zones.map((z) => (
                          <SelectItem key={z} value={z}>
                            {z}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </Panel>
              </section>
            )}

            {/* Tab 2: Weather & Notifications */}
            {currentSection === 'weather' && (
              <>
                <section
                  id="weather"
                  className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
                >
                  <h2 className="section-title hidden items-center gap-2 px-1">
                    <CloudSun className="size-3.5" />
                    {t('settings.weatherCard')}
                  </h2>
                  <Panel className="divide-y divide-[var(--line-2)]">
                    <div className="grid gap-2 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:items-center">
                      <p className="text-[13px] font-medium text-[var(--fg)]">
                        {t('settings.city')}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Input
                          aria-label={t('settings.cityAria')}
                          placeholder={t('settings.cityPlaceholder')}
                          value={cityDraft}
                          onChange={(e) => setCityDraft(e.target.value)}
                          className="h-8 flex-1 md:h-8"
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 md:h-8"
                          disabled={
                            cityDraft.trim() === serverCity.trim() || savingKey === 'weather_city'
                          }
                          onClick={() => void patchSetting({ weather_city: cityDraft.trim() })}
                        >
                          {t('common.save')}
                        </Button>
                      </div>
                    </div>

                    {isAdmin ? (
                      <>
                    <div className="px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-[var(--fg)]">
                            {t('settings.amapKey')}
                          </span>
                          {s['amap_weather_key'] && (
                            <Badge variant="success" className="font-mono">
                              {t('settings.keyConfigured', { masked: s['amap_weather_key'] })}
                            </Badge>
                          )}
                          <a
                            href="https://console.amap.com/dev/key/app"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[11px] text-[var(--accent)] hover:underline"
                          >
                            {t('settings.applyLink')}
                            <ExternalLink className="size-3" />
                          </a>
                        </div>
                        <Toggle
                          label={t('settings.enableAmap')}
                          hideLabel
                          checked={
                            s['weather_amap_enabled'] !== 'false' &&
                            s['weather_amap_enabled'] !== '0'
                          }
                          onChange={(v) =>
                            void patchSetting({ weather_amap_enabled: v ? 'true' : 'false' })
                          }
                        />
                      </div>
                      <Collapsible
                        open={
                          s['weather_amap_enabled'] !== 'false' && s['weather_amap_enabled'] !== '0'
                        }
                        className="data-[open=true]:mt-2"
                      >
                          <div className="flex items-center gap-1.5 pt-0.5">
                            <Input
                              type="password"
                              aria-label={t('settings.amapKey')}
                              placeholder={
                                s['amap_weather_key']
                                  ? t('settings.newKeyPlaceholder')
                                  : t('settings.amapPlaceholder')
                              }
                              value={amapKey}
                              onChange={(e) => setAmapKey(e.target.value)}
                              className="h-8 flex-1 md:h-8"
                            />
                            {s['amap_weather_key'] && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 md:h-8"
                                disabled={savingKey === 'amap_weather_key'}
                                onClick={async () => {
                                  const ok = await confirm(
                                    t('settings.clearAmapTitle'),
                                    t('settings.clearAmapDesc'),
                                    true,
                                  );
                                  if (!ok) return;
                                  void patchSetting(
                                    { amap_weather_key: '' },
                                    t('settings.clearedAmap'),
                                  );
                                }}
                              >
                                {t('common.clear')}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 md:h-8"
                              disabled={!amapKey.trim() || savingKey === 'amap_weather_key'}
                              onClick={() =>
                                void patchSetting({ amap_weather_key: amapKey.trim() }).then(() =>
                                  setAmapKey(''),
                                )
                              }
                            >
                              {t('common.save')}
                            </Button>
                          </div>
                      </Collapsible>
                    </div>

                    <div className="px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-[var(--fg)]">
                            WeatherAPI Key
                          </span>
                          {s['weather_api_key'] && (
                            <Badge variant="success" className="font-mono">
                              {t('settings.keyConfigured', { masked: s['weather_api_key'] })}
                            </Badge>
                          )}
                          <a
                            href="https://www.weatherapi.com/my/"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[11px] text-[var(--accent)] hover:underline"
                          >
                            {t('settings.applyLink')}
                            <ExternalLink className="size-3" />
                          </a>
                        </div>
                        <Toggle
                          label={t('settings.enableWeatherApi')}
                          hideLabel
                          checked={
                            s['weather_api_enabled'] !== 'false' && s['weather_api_enabled'] !== '0'
                          }
                          onChange={(v) =>
                            void patchSetting({ weather_api_enabled: v ? 'true' : 'false' })
                          }
                        />
                      </div>
                      <Collapsible
                        open={
                          s['weather_api_enabled'] !== 'false' && s['weather_api_enabled'] !== '0'
                        }
                        className="data-[open=true]:mt-2"
                      >
                          <div className="flex items-center gap-1.5 pt-0.5">
                            <Input
                              type="password"
                              aria-label="WeatherAPI Key"
                              placeholder={
                                s['weather_api_key']
                                  ? t('settings.newKeyPlaceholder')
                                  : 'WeatherAPI Key'
                              }
                              value={weatherApiKey}
                              onChange={(e) => setWeatherApiKey(e.target.value)}
                              className="h-8 flex-1 md:h-8"
                            />
                            {s['weather_api_key'] && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 md:h-8"
                                disabled={savingKey === 'weather_api_key'}
                                onClick={async () => {
                                  const ok = await confirm(
                                    t('settings.clearWeatherApiTitle'),
                                    t('settings.clearWeatherApiDesc'),
                                    true,
                                  );
                                  if (!ok) return;
                                  void patchSetting(
                                    { weather_api_key: '' },
                                    t('settings.clearedWeatherApi'),
                                  );
                                }}
                              >
                                {t('common.clear')}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 md:h-8"
                              disabled={!weatherApiKey.trim() || savingKey === 'weather_api_key'}
                              onClick={() =>
                                void patchSetting({ weather_api_key: weatherApiKey.trim() }).then(() =>
                                  setWeatherApiKey(''),
                                )
                              }
                            >
                              {t('common.save')}
                            </Button>
                          </div>
                      </Collapsible>
                    </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                        <span className="text-[13px] font-medium text-[var(--fg)]">
                          {t('settings.weatherSource')}
                        </span>
                        <Badge variant={settingsQuery.data?.weather?.key_set ? 'success' : 'subtle'}>
                          {settingsQuery.data?.weather?.key_set
                            ? t('settings.weatherShared')
                            : t('settings.weatherPendingAdmin')}
                        </Badge>
                      </div>
                    )}

                    <div className="px-3.5 py-2.5">
                      <Toggle
                        label={t('settings.ipFallback')}
                        checked={
                          s['weather_ip_fallback'] !== 'false' && s['weather_ip_fallback'] !== '0'
                        }
                        onChange={(v) =>
                          void patchSetting({ weather_ip_fallback: v ? 'true' : 'false' })
                        }
                      />
                    </div>
                  </Panel>
                </section>

                <PushSettings />
                <QuickCaptureSettings />
                <InstallAppCard />
              </>
            )}

            {/* Tab 3: E-Ink Devices */}
            {currentSection === 'devices' && (
              <>
                <DeviceThemePicker />

                <section
                  id="devices"
                  className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h2 className="section-title flex items-center gap-2">
                      <Smartphone className="size-3.5" />
                      {t('settings.devicesHeading')}
                    </h2>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 md:h-8"
                      onClick={() => {
                        setPairResult(null);
                        setPairDialogOpen(true);
                      }}
                    >
                      <Plus className="size-3.5" />
                      {t('settings.addDeviceTitle')}
                    </Button>
                  </div>
                  <Panel className="divide-y divide-[var(--line-2)]">
                    {devicesQuery.isPending && !devicesQuery.data ? (
                      <CardListSkeleton rows={2} />
                    ) : devices.length === 0 ? (
                      <div className="flex flex-col items-start gap-2.5 p-4 text-[12.5px] text-[var(--muted)] sm:flex-row sm:items-center sm:justify-between">
                        <div className="space-y-0.5">
                          <p className="font-medium text-[var(--fg)]">
                            {t('settings.noDevicesTitle')}
                          </p>
                          <p>{t('settings.noDevicesDesc')}</p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setPairResult(null);
                            setPairDialogOpen(true);
                          }}
                        >
                          <Plus className="size-3.5" />
                          {t('settings.addDeviceTitle')}
                        </Button>
                      </div>
                    ) : (
                      devices.map((dev) => {
                        const busy = deviceBusyId === dev.id;
                        return (
                          <div key={dev.id} className="space-y-2.5 p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`size-2 rounded-full ${
                                    dev.online ? 'bg-[var(--success)]' : 'bg-[var(--error)]'
                                  }`}
                                />
                                <span className="font-semibold text-[var(--fg)]">{dev.name}</span>
                                <span className="font-mono text-[11px] text-[var(--muted)]">
                                  {dev.id}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums text-[var(--muted)]">
                                {dev.battery_label && (
                                  <span>{t('settings.battery', { val: dev.battery_label })}</span>
                                )}
                                {dev.climate && <span>{dev.climate}</span>}
                                {dev.firmware && (
                                  <span>{t('settings.firmware', { val: dev.firmware })}</span>
                                )}
                                <span>
                                  {dev.since ||
                                    (dev.online ? t('common.online') : t('common.offline'))}
                                </span>
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-sm"
                                      aria-label={t('settings.deviceMoreAria', { name: dev.name })}
                                      disabled={busy}
                                    >
                                      <MoreHorizontal className="size-4" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" collisionPadding={8}>
                                    <DropdownMenuItem
                                      onSelect={() => {
                                        setRenameTarget({ id: dev.id, name: dev.name });
                                        setRenameValue(dev.name);
                                      }}
                                    >
                                      {t('common.rename')}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onSelect={() => {
                                        const input = document.getElementById(
                                          `fw-upload-${dev.id}`,
                                        ) as HTMLInputElement | null;
                                        input?.click();
                                      }}
                                    >
                                      <Upload className="size-3.5" />
                                      {t('settings.uploadFirmware')}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      onSelect={async () => {
                                        const ok = await confirm(
                                          t('settings.rotateTokenTitle', { name: dev.name }),
                                          t('settings.rotateTokenDesc'),
                                          true,
                                        );
                                        if (!ok) return;
                                        setDeviceBusyId(dev.id);
                                        try {
                                          const res = await api.pairDevice({
                                            id: dev.id,
                                            name: dev.name,
                                            rotate: true,
                                          });
                                          await client.invalidateQueries({
                                            queryKey: keys.devices,
                                          });
                                          setPairResult(res);
                                          setPairDialogOpen(true);
                                        } catch (err) {
                                          toast.error(formatUserError(err));
                                        } finally {
                                          setDeviceBusyId('');
                                        }
                                      }}
                                    >
                                      <KeyRound className="size-3.5" />
                                      {t('settings.rotateToken')}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      onSelect={async () => {
                                        const ok = await confirm(
                                          t('settings.resetFactoryTitle', { name: dev.name }),
                                          t('settings.resetFactoryDesc'),
                                          true,
                                        );
                                        if (!ok) return;
                                        void runDeviceAction(
                                          dev.id,
                                          () => api.factoryResetDevice(dev.id),
                                          t('settings.resetFactorySent'),
                                        );
                                      }}
                                    >
                                      <RotateCcw className="size-3.5" />
                                      {t('settings.resetFactory')}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      variant="destructive"
                                      onSelect={async () => {
                                        const ok = await confirm(
                                          t('settings.unbindTitle', { name: dev.name }),
                                          t('settings.unbindDesc'),
                                          true,
                                        );
                                        if (!ok) return;
                                        void runDeviceAction(
                                          dev.id,
                                          () => api.deleteDevice(dev.id),
                                          t('settings.unboundToast'),
                                        );
                                      }}
                                    >
                                      <Trash2 className="size-3.5" />
                                      {t('settings.unbind')}
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 md:h-8"
                                disabled={busy}
                                onClick={() =>
                                  void runDeviceAction(
                                    dev.id,
                                    () => api.refreshDevice(dev.id),
                                    t('settings.refreshSent'),
                                  )
                                }
                              >
                                <RefreshCw className="size-3" />
                                {t('settings.refreshNow')}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 md:h-8"
                                disabled={busy}
                                onClick={() =>
                                  void runDeviceAction(
                                    dev.id,
                                    () => api.previewSound(dev.id),
                                    t('settings.testSoundSent'),
                                  )
                                }
                              >
                                <Volume2 className="size-3" />
                                {t('settings.testSound')}
                              </Button>
                              <input
                                id={`fw-upload-${dev.id}`}
                                type="file"
                                accept=".bin"
                                className="sr-only"
                                disabled={busy}
                                onChange={(e) => {
                                  const file = e.currentTarget.files?.[0];
                                  e.currentTarget.value = '';
                                  if (!file) return;
                                  const sizeText = formatBytes(file.size) || `${file.size} B`;
                                  void confirm(
                                    t('settings.pushFwTitle'),
                                    t('settings.pushFwDesc', {
                                      file: file.name,
                                      size: sizeText,
                                      device: dev.name,
                                    }),
                                    true,
                                  ).then((ok) => {
                                    if (!ok) return;
                                    void runDeviceAction(
                                      dev.id,
                                      () => api.uploadFirmware(file, { push: true }),
                                      t('settings.fwUploaded', { file: file.name }),
                                    );
                                  });
                                }}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}

                    {/* Board behavior defaults */}
                    <div className="space-y-3 p-3.5">
                      <Toggle
                        label={t('settings.nightOff')}
                        checked={nightOff}
                        onChange={(v) => void patchSetting({ night_off: v ? 'true' : 'false' })}
                      />
                      <Collapsible open={nightOff}>
                        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pb-1">
                            <span className="shrink-0 text-[12.5px] font-medium text-[var(--fg)]">
                              {t('settings.nightWindow')}
                            </span>
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <TimePicker
                                required
                                ariaLabel={t('settings.nightStartAria')}
                                value={nightStart}
                                onChange={(v) => {
                                  setNightStart(v);
                                  saveNightTimesIfChanged(v, nightEnd);
                                }}
                                className="h-8 w-[104px] md:h-8"
                              />
                              <span className="text-[var(--muted)]">{t('common.to')}</span>
                              <TimePicker
                                required
                                ariaLabel={t('settings.nightEndAria')}
                                value={nightEnd}
                                onChange={(v) => {
                                  setNightEnd(v);
                                  saveNightTimesIfChanged(nightStart, v);
                                }}
                                className="h-8 w-[104px] md:h-8"
                              />
                            </div>
                          </div>
                      </Collapsible>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line-2)] pt-2.5">
                        <span className="text-[12.5px] font-medium text-[var(--fg)]">
                          {t('settings.speakerVolume')}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <input
                            type="range"
                            aria-label={t('settings.speakerVolume')}
                            min={0}
                            max={100}
                            step={5}
                            value={soundVolume}
                            onChange={(e) => scheduleVolumeSave(e.target.value)}
                            className="ui-range w-32"
                          />
                          <span className="w-7 text-right text-[12px] tabular-nums text-[var(--muted)]">
                            {soundVolume}
                          </span>
                        </div>
                      </div>
                      <div className="grid gap-y-2 border-t border-[var(--line-2)] pt-2.5 sm:grid-cols-2 sm:gap-x-8">
                        <Toggle
                          label={t('settings.keySound')}
                          checked={s['sound_keys'] !== 'false' && s['sound_keys'] !== '0'}
                          onChange={(v) => void patchSetting({ sound_keys: v ? 'true' : 'false' })}
                        />
                        <Toggle
                          label={t('settings.alarmReminder')}
                          checked={s['sound_alarm'] !== 'false' && s['sound_alarm'] !== '0'}
                          onChange={(v) => void patchSetting({ sound_alarm: v ? 'true' : 'false' })}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12.5px] text-[var(--fg-2)]">
                          {t('settings.leadMinutesLabel')}
                        </span>
                        <Select
                          value={serverAlarmLead}
                          onValueChange={(v) => void patchSetting({ alarm_lead_minutes: v })}
                        >
                          <SelectTrigger
                            aria-label={t('settings.leadMinutesAria')}
                            className="h-8 min-w-[132px]"
                          >
                            <SelectValue placeholder={t('settings.selectLeadPlaceholder')} />
                          </SelectTrigger>
                          <SelectContent align="end">
                            {leadOptions.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </Panel>
                </section>
                <DevicePairDialog
                  open={pairDialogOpen}
                  onOpenChange={(next) => {
                    setPairDialogOpen(next);
                    if (!next) setPairResult(null);
                  }}
                  initialResult={pairResult}
                  onCreated={() => {
                    void client.invalidateQueries({ queryKey: keys.devices });
                  }}
                />
                <Dialog
                  open={Boolean(renameTarget)}
                  onOpenChange={(next) => {
                    if (!next) setRenameTarget(null);
                  }}
                >
                  <DialogContent className="max-w-[360px]">
                    <form
                      className="space-y-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!renameTarget || !renameValue.trim()) return;
                        const target = renameTarget;
                        const nextName = renameValue.trim();
                        setRenameTarget(null);
                        void runDeviceAction(
                          target.id,
                          () => api.renameDevice(target.id, nextName),
                          t('settings.deviceRenamed'),
                        );
                      }}
                    >
                      <DialogHeader>
                        <DialogTitle>{t('common.rename')}</DialogTitle>
                        <DialogDescription className="sr-only">
                          {renameTarget ? t('settings.renameDeviceAria', { name: renameTarget.name }) : ''}
                        </DialogDescription>
                      </DialogHeader>
                      <Input
                        autoFocus
                        aria-label={
                          renameTarget ? t('settings.renameDeviceAria', { name: renameTarget.name }) : ''
                        }
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        maxLength={40}
                      />
                      <DialogFooter>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setRenameTarget(null)}
                        >
                          {t('common.cancel')}
                        </Button>
                        <Button type="submit" disabled={!renameValue.trim()}>
                          {t('common.save')}
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </>
            )}

            {/* Tab 4: Users & Invites (admin only) */}
            {isAdmin && currentSection === 'users' && (
              <AdminUsersPanel currentUserId={accountQuery.data?.user_id} />
            )}

            {/* Tab 5: Backup & Security */}
            {currentSection === 'security' && (
              <>
                <section
                  id="security"
                  className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-5 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
                >
                  {/* 1. Account info */}
                  {accountQuery.data?.username && (
                    <div className="space-y-2">
                      <h2 className="section-title flex items-center gap-2 px-1">
                        <ShieldCheck className="size-3.5" />
                        {t('settings.accountInfo')}
                      </h2>
                      <Panel className="divide-y divide-[var(--line-2)]">
                        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-[var(--fg)]">
                              {accountQuery.data.display_name || accountQuery.data.username}
                            </span>
                            <span className="shrink-0 font-mono text-[12px] text-[var(--muted)]">
                              @{accountQuery.data.username}
                            </span>
                          </div>
                          <Badge variant={isAdmin ? 'accent' : 'subtle'}>
                            {isAdmin ? t('common.admin') : t('common.member')}
                          </Badge>
                        </div>
                        <form
                          onSubmit={(e) => void saveDisplayName(e)}
                          className="flex items-center justify-between gap-2 px-3.5 py-2"
                        >
                          <label
                            htmlFor="account-display-name"
                            className="shrink-0 text-[12.5px] text-[var(--fg-2)]"
                          >
                            {t('settings.displayName')}
                          </label>
                          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:max-w-[300px]">
                            <Input
                              id="account-display-name"
                              aria-label={t('settings.displayName')}
                              value={displayNameDraft}
                              onChange={(e) => setDisplayNameDraft(e.target.value)}
                              maxLength={40}
                              className="h-8 flex-1 md:h-8"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              variant="outline"
                              className="h-8 shrink-0 md:h-8"
                              disabled={displayNameBusy || !displayNameDraft.trim()}
                            >
                              {displayNameBusy ? t('common.saving') : t('common.save')}
                            </Button>
                          </div>
                        </form>
                      </Panel>
                    </div>
                  )}

                  {/* 2. Data & backups */}
                  <div className="space-y-2">
                    <h2 className="section-title flex items-center gap-2 px-1">
                      <Database className="size-3.5" />
                      {isAdmin ? t('settings.dataAndBackup') : t('settings.personalData')}
                    </h2>
                    <Panel className="divide-y divide-[var(--line-2)]">
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                        <span className="text-[12.5px] font-medium text-[var(--fg)]">
                          {t('settings.personalData')}
                        </span>
                        <a
                          href="/api/v2/account/export"
                          className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12.5px] font-medium text-[var(--fg)] hover:border-[var(--line-strong)]"
                        >
                          <Download className="size-3.5" />
                          {t('settings.exportJson')}
                        </a>
                      </div>
                      {isAdmin && (
                        <div className="space-y-2.5 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-[13px] font-semibold text-[var(--fg)]">
                                  {backupsQuery.data?.cloud_on
                                    ? t('settings.dbBackup')
                                    : t('settings.serverBackup')}
                                </p>
                                <Badge variant="subtle">{t('settings.adminOnly')}</Badge>
                              </div>
                              {backupsQuery.data?.dir && (
                                <p className="mt-0.5 text-[11.5px] text-[var(--muted)]">
                                  {t('settings.autoBackupDir')}{' '}
                                  <code className="font-mono break-all">
                                    {backupsQuery.data.dir}
                                  </code>
                                  {backupsQuery.data.cloud_on && (
                                    <>
                                      {' '}
                                      {t('settings.cloudSyncHint')}
                                      {backupsQuery.data.last_cloud
                                        ? t('settings.lastCloud', {
                                            time: backupsQuery.data.last_cloud,
                                          })
                                        : ''}
                                    </>
                                  )}
                                </p>
                              )}
                              {backupsQuery.data?.last_local && (
                                <p className="text-[11.5px] text-[var(--muted)]">
                                  {t('settings.lastLocal', { time: backupsQuery.data.last_local })}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href="/api/v2/backup/export"
                                className="inline-flex h-8 items-center rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12.5px] font-medium text-[var(--fg)] hover:border-[var(--line-strong)]"
                              >
                                {t('settings.exportFull')}
                              </a>
                              <label
                                className={`inline-flex h-8 cursor-pointer items-center rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12.5px] font-medium text-[var(--fg)] hover:border-[var(--line-strong)] ${restoreBusy ? 'pointer-events-none opacity-60' : ''}`}
                              >
                                {restoreBusy ? t('settings.restoring') : t('settings.restoreBackup')}
                                <input
                                  type="file"
                                  accept=".tar.gz,.tgz,.db"
                                  className="sr-only"
                                  disabled={restoreBusy}
                                  onChange={(e) => {
                                    const file = e.currentTarget.files?.[0];
                                    e.currentTarget.value = '';
                                    if (!file) return;
                                    void confirm(
                                      t('settings.restoreTitle', { file: file.name }),
                                      t('settings.restoreDesc'),
                                      true,
                                    ).then(async (ok) => {
                                      if (!ok) return;
                                      setRestoreBusy(true);
                                      try {
                                        await api.restoreBackup(file);
                                        await client.invalidateQueries();
                                        toast.success(t('settings.restoredToast'));
                                      } catch (err) {
                                        toast.error(formatUserError(err));
                                      } finally {
                                        setRestoreBusy(false);
                                      }
                                    });
                                  }}
                                />
                              </label>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 md:h-8"
                                disabled={backupBusy}
                                onClick={() => void runBackupNow()}
                              >
                                {backupBusy ? t('settings.backingUp') : t('settings.backupNow')}
                              </Button>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line-2)] pt-2.5">
                            <p className="text-[12.5px] font-medium text-[var(--fg)]">
                              {t('settings.retention')}
                            </p>
                            <SegmentedTabs
                              ariaLabel={t('settings.retention')}
                              value={
                                (['3', '7', '14', '30'].includes(s['backup_keep_days'] ?? '')
                                  ? s['backup_keep_days']
                                  : '7') as '3' | '7' | '14' | '30'
                              }
                              onChange={(v) => void patchSetting({ backup_keep_days: v })}
                              options={[
                                { value: '3', label: `3 ${t('common.dayUnit')}` },
                                { value: '7', label: `7 ${t('common.dayUnit')}` },
                                { value: '14', label: `14 ${t('common.dayUnit')}` },
                                { value: '30', label: `30 ${t('common.dayUnit')}` },
                              ]}
                            />
                          </div>
                          {backupsQuery.isPending && !backupsQuery.data ? (
                            <CardListSkeleton
                              rows={2}
                              className="rounded-[8px] bg-[var(--surface-2)]"
                            />
                          ) : (
                            backups.length > 0 && (
                              <ul className="divide-y divide-[var(--line-2)] overflow-clip rounded-[8px] bg-[var(--surface-2)]">
                                {backups.slice(0, 6).map((b) => (
                                  <li
                                    key={b.name}
                                    className="flex items-center justify-between gap-2 px-3 py-1.5 text-[12px]"
                                  >
                                    <span className="min-w-0 flex-1 truncate font-mono text-[var(--fg)]">
                                      {b.name}
                                    </span>
                                    {b.when && (
                                      <span className="shrink-0 tabular-nums text-[var(--muted)]">
                                        {b.when}
                                      </span>
                                    )}
                                    {b.where && (
                                      <span className="shrink-0 rounded-[4px] bg-[var(--surface)] px-1.5 py-0 text-[10.5px] text-[var(--fg-2)]">
                                        {b.where}
                                      </span>
                                    )}
                                    {b.size ? (
                                      <span className="shrink-0 tabular-nums text-[var(--muted)]">
                                        {formatBytes(b.size)}
                                      </span>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            )
                          )}
                        </div>
                      )}
                      {isAdmin && (
                        <div className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-[var(--fg)]">
                              {t('settings.diagLogs')}
                            </p>
                            <p className="mt-0.5 text-[11.5px] text-[var(--muted)]">
                              {adminLogsQuery.data
                                ? t('settings.diagLogsSummary', {
                                    days: adminLogsQuery.data.keep_days,
                                    maxMb: adminLogsQuery.data.max_total_mb,
                                    size: formatBytes(adminLogsQuery.data.total_bytes),
                                  })
                                : adminLogsQuery.error
                                  ? t('settings.diagLogsErr')
                                  : t('settings.diagLogsLoading')}
                            </p>
                            {adminLogsQuery.data?.dir && (
                              <code className="mt-0.5 block break-all font-mono text-[11px] text-[var(--faint)]">
                                {adminLogsQuery.data.dir}
                              </code>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => setLogsOpen(true)}
                            >
                              {t('common.view')}
                            </Button>
                            <Button asChild size="xs" variant="outline">
                              <a href="/api/v2/admin/logs/download" download>
                                {t('common.download')}
                              </a>
                            </Button>
                          </div>
                        </div>
                      )}
                    </Panel>
                  </div>

                  {/* 3. Change password */}
                  <div className="space-y-2">
                    <h2 className="section-title flex items-center gap-2 px-1">
                      <KeyRound className="size-3.5" />
                      {t('settings.changePassword')}
                    </h2>
                    <Panel>
                      <form onSubmit={changePassword} className="divide-y divide-[var(--line-2)]">
                        <label className="grid min-h-12 items-center gap-1 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:gap-3">
                          <span className="text-[12.5px] text-[var(--fg-2)]">
                            {t('settings.currentPw')}
                          </span>
                          <Input
                            type="password"
                            value={current}
                            placeholder={t('settings.currentPwPlaceholder')}
                            autoComplete="current-password"
                            onChange={(e) => setCurrent(e.target.value)}
                            required
                            className="h-8 md:h-8"
                          />
                        </label>
                        <label className="grid min-h-12 items-center gap-1 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:gap-3">
                          <span className="text-[12.5px] text-[var(--fg-2)]">
                            {t('settings.newPw')}
                          </span>
                          <Input
                            type="password"
                            value={next}
                            placeholder={t('settings.newPwPlaceholder')}
                            autoComplete="new-password"
                            onChange={(e) => setNext(e.target.value)}
                            required
                            className="h-8 md:h-8"
                          />
                        </label>
                        <label className="grid min-h-12 items-center gap-1 px-3.5 py-2 sm:grid-cols-[1fr_minmax(220px,55%)] sm:gap-3">
                          <span className="text-[12.5px] text-[var(--fg-2)]">
                            {t('settings.confirmPw')}
                          </span>
                          <Input
                            type="password"
                            value={again}
                            placeholder={t('settings.confirmPwPlaceholder')}
                            autoComplete="new-password"
                            onChange={(e) => setAgain(e.target.value)}
                            required
                            className="h-8 md:h-8"
                          />
                        </label>
                        <div className="flex items-center justify-end px-3.5 py-2.5">
                          <Button
                            type="submit"
                            size="sm"
                            className="h-8 w-full sm:w-auto md:h-8"
                            disabled={pwdBusy}
                          >
                            {pwdBusy ? t('common.saving') : t('settings.changePassword')}
                          </Button>
                        </div>
                      </form>
                    </Panel>
                  </div>

                  {/* 4. Login sessions */}
                  <div className="space-y-2">
                    <h2 className="section-title flex items-center gap-2 px-1">
                      <LogOut className="size-3.5" />
                      {t('settings.sessions')}
                    </h2>
                    <Panel>
                      <div className="grid grid-cols-2 gap-2.5 p-3.5 sm:flex sm:items-center sm:justify-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-9 sm:h-8 md:h-8"
                          onClick={() => void logout()}
                        >
                          <LogOut className="size-3.5" />
                          {t('settings.logoutCurrent')}
                        </Button>
                        <Button
                          type="button"
                          variant="destructiveOutline"
                          size="sm"
                          className="h-9 sm:h-8 md:h-8"
                          onClick={() => void logoutAll()}
                        >
                          <LogOut className="size-3.5" />
                          {t('settings.logoutAll')}
                        </Button>
                      </div>
                    </Panel>
                  </div>
                </section>

                {isAdmin && (
                <section
                  id="update"
                  className="scroll-mt-[calc(var(--mobile-top-offset)+12px)] space-y-2 md:scroll-mt-[calc(var(--desktop-top-offset)+16px)]"
                >
                  <h2 className="section-title flex items-center gap-2 px-1">
                    <RefreshCw className="size-3.5" />
                    {t('settings.versionHeading')}
                  </h2>
                  <Panel className="divide-y divide-[var(--line-2)]">
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[13px] font-semibold text-[var(--fg)]">
                            {t('settings.currentVersion')}{' '}
                            <span className="font-mono tabular-nums">
                              {updateQuery.data?.version ? `v${updateQuery.data.version}` : '—'}
                            </span>
                          </p>
                          {updateQuery.data?.deploy_mode && (
                            <Badge variant="subtle">
                              {updateQuery.data.deploy_mode === 'docker'
                                ? t('settings.deployDocker')
                                : t('settings.deployService')}
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[var(--muted)]">
                          {updateQuery.isLoading ? (
                            <Skeleton className="mt-1 h-3.5 w-44 rounded-full" />
                          ) : (
                            <>
                              {updateQuery.data?.error || updateQuery.data?.status || ''}
                              {updateQuery.data?.checked_at
                                ? `${updateQuery.data?.error || updateQuery.data?.status ? ' · ' : ''}${formatCheckedAt(updateQuery.data.checked_at, t)}`
                                : ''}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {updateQuery.data?.has_update && updateQuery.data.url && (
                          <a
                            href={updateQuery.data.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center gap-1 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--fg)] hover:border-[var(--line-strong)]"
                          >
                            {t('settings.releaseNotes')}
                            <ExternalLink className="size-3" />
                          </a>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 md:h-8"
                          disabled={updateBusy}
                          onClick={() => void runCheckUpdate()}
                        >
                          <RefreshCw className={`size-3.5 ${updateBusy ? 'animate-spin' : ''}`} />
                          {updateBusy ? t('common.checking') : t('settings.checkUpdate')}
                        </Button>
                      </div>
                    </div>

                    {(updateQuery.data?.deploy_mode === 'docker' ||
                      updateQuery.data?.has_update) && (
                      <details className="group p-3.5">
                        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg)] [&::-webkit-details-marker]:hidden">
                          <ChevronRight className="size-3.5 text-[var(--muted)] transition-transform group-open:rotate-90" />
                          {t('settings.selfHostUpgrade')}
                          {updateQuery.data?.has_update && (
                            <Badge variant="accent" className="ml-1">
                              {t('settings.newVersionBadge', { version: updateQuery.data.latest })}
                            </Badge>
                          )}
                        </summary>
                        <div className="mt-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[12px] text-[var(--muted)]">
                              {t('settings.upgradeDesc')}
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 md:h-8"
                              onClick={() => void copyUpgradeCmd()}
                            >
                              <Copy className="size-3.5" />
                              {copiedUpgradeCmd ? t('common.copied') : t('settings.copyCmd')}
                            </Button>
                          </div>
                          <code className="block rounded-[6px] border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--fg)] select-all">
                            docker compose pull && docker compose up -d
                          </code>
                          <p className="text-[11px] text-[var(--muted)]">
                            {t('settings.upgradeWatchtower')}
                          </p>
                        </div>
                      </details>
                    )}
                  </Panel>
                </section>
                )}
              </>
            )}
          </>
        )}
      </div>

      <Dialog open={logsOpen} onOpenChange={setLogsOpen}>
        <DialogContent className="max-w-[760px]">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span>{t('settings.diagLogs')}</span>
              <span className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={adminLogsQuery.isFetching}
                  onClick={() => void adminLogsQuery.refetch()}
                >
                  <RefreshCw className={adminLogsQuery.isFetching ? 'size-3 spinning' : 'size-3'} />
                  {t('common.refresh')}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!adminLogsQuery.data?.lines?.length}
                  onClick={() => {
                    const text = (adminLogsQuery.data?.lines ?? []).join('\n');
                    void navigator.clipboard
                      ?.writeText(text)
                      .then(() => toast.success(t('settings.logsCopied')))
                      .catch(() => toast.error(t('settings.logsCopyErr')));
                  }}
                >
                  <Copy className="size-3" />
                  {t('common.copy')}
                </Button>
              </span>
            </DialogTitle>
            <DialogDescription>
              {adminLogsQuery.data
                ? t('settings.logsModalMeta', {
                    lines: adminLogsQuery.data.lines.length,
                    days: adminLogsQuery.data.keep_days,
                    maxMb: adminLogsQuery.data.max_total_mb,
                  })
                : t('settings.logsModalFallback')}
            </DialogDescription>
          </DialogHeader>

          {adminLogsQuery.isPending ? (
            <div className="space-y-2 py-4">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          ) : adminLogsQuery.error ? (
            <InlineAlert>{formatUserError(adminLogsQuery.error)}</InlineAlert>
          ) : (adminLogsQuery.data?.lines?.length ?? 0) === 0 ? (
            <p className="py-8 text-center text-[13px] text-[var(--muted)]">
              {t('settings.logsEmpty')}
            </p>
          ) : (
            <pre className="max-h-[56dvh] overflow-auto rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-all text-[var(--fg)] select-text">
              {(adminLogsQuery.data?.lines ?? []).join('\n')}
            </pre>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
