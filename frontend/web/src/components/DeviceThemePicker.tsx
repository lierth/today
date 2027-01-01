import { useState } from 'react';
import { Check, ChevronRight, Monitor } from 'lucide-react';
import { toast } from 'sonner';
import type { BoardThemeId, Device } from '@today/shared';
import { api, formatUserError } from '@/lib/api';
import { keys, useDevices, useSettings } from '@/lib/queries';
import { translate, useI18n } from '@/lib/i18n';
import { useQueryClient } from '@tanstack/react-query';
import { Badge } from './ui/badge';
import { Collapsible } from './ui/collapsible';
import { Panel } from './ui/panel';
import { cn } from '@/lib/utils';

const BOARD_THEMES: {
  id: BoardThemeId;
  name: string;
}[] = [
  { id: 'desk-split', get name() { return translate('boardTheme.deskSplit'); } },
  { id: 'swiss-clock', get name() { return translate('boardTheme.swissClock'); } },
  { id: 'bento-ink', get name() { return translate('boardTheme.bentoInk'); } },
  { id: 'timeline', get name() { return translate('boardTheme.timeline'); } },
  { id: 'life-board', get name() { return translate('boardTheme.lifeBoard'); } },
  { id: 'zen-paper', get name() { return translate('boardTheme.zenPaper'); } },
  { id: 'dense-list', get name() { return translate('boardTheme.denseList'); } },
];

const VALID_THEME_IDS = new Set<string>(BOARD_THEMES.map((t) => t.id));

function normalizeBoardTheme(raw?: string): BoardThemeId {
  return raw && VALID_THEME_IDS.has(raw) ? (raw as BoardThemeId) : 'desk-split';
}

function FallbackPreview({ id }: { id: BoardThemeId }) {
  return (
    <div className="flex h-full w-full flex-col justify-between bg-[#f4f2ec] p-1.5 font-mono text-[8px] leading-tight text-[#1b1916]">
      <div className="mb-1 flex items-center justify-between border-b border-[#1b1916] pb-0.5 text-[7px]">
        <span>{translate('boardTheme.previewSample')}</span>
        <span>09:30</span>
      </div>
      {id === 'desk-split' && (
        <div className="grid flex-1 grid-cols-[1fr_1.3fr] gap-1.5">
          <div className="flex flex-col items-center justify-center rounded-[2px] border border-[#1b1916] bg-[#1b1916]/5">
            <div className="text-[16px] font-bold leading-none">01</div>
            <div className="mt-0.5 text-[6px] opacity-70">FRI</div>
          </div>
          <div className="flex flex-col justify-center space-y-1">
            <div className="h-1.5 w-full rounded-[1px] bg-[#1b1916]/80" />
            <div className="h-1.5 w-4/5 rounded-[1px] bg-[#1b1916]/55" />
            <div className="h-1.5 w-3/5 rounded-[1px] bg-[#1b1916]/35" />
          </div>
        </div>
      )}
      {id === 'swiss-clock' && (
        <div className="flex flex-1 flex-col items-start justify-center px-0.5">
          <div className="text-[22px] font-black leading-none tracking-tighter">09:30</div>
          <div className="mt-1 h-[1.5px] w-full bg-[#1b1916]" />
          <div className="mt-1 flex w-full items-center justify-between gap-1">
            <div className="h-1.5 w-2/3 rounded-[1px] bg-[#1b1916]/75" />
            <div className="h-1.5 w-1/5 rounded-[1px] bg-[#1b1916]/35" />
          </div>
        </div>
      )}
      {id === 'bento-ink' && (
        <div className="grid flex-1 grid-cols-3 grid-rows-2 gap-1">
          <div className="col-span-2 rounded-[2px] border border-[#1b1916] bg-[#1b1916]/10" />
          <div className="rounded-[2px] border border-[#1b1916]" />
          <div className="rounded-[2px] border border-[#1b1916]" />
          <div className="col-span-2 rounded-[2px] border border-[#1b1916] bg-[#1b1916]/5" />
        </div>
      )}
      {id === 'timeline' && (
        <div className="flex flex-1 flex-col justify-center space-y-1 pl-1">
          <div className="flex items-center gap-1">
            <span className="size-1.5 shrink-0 rounded-full bg-[#1b1916]" />
            <div className="h-1.5 w-4/5 rounded-[1px] bg-[#1b1916]/80" />
          </div>
          <div className="flex items-center gap-1">
            <span className="size-1.5 shrink-0 rounded-full border border-[#1b1916]" />
            <div className="h-1.5 w-3/4 rounded-[1px] bg-[#1b1916]/55" />
          </div>
          <div className="flex items-center gap-1">
            <span className="size-1.5 shrink-0 rounded-full border border-[#1b1916]" />
            <div className="h-1.5 w-2/3 rounded-[1px] bg-[#1b1916]/35" />
          </div>
        </div>
      )}
      {id === 'life-board' && (
        <div className="grid flex-1 grid-cols-[1.2fr_1fr] gap-1.5">
          <div className="flex flex-col justify-between rounded-[2px] border border-[#1b1916] p-1">
            <div className="h-1.5 w-3/4 rounded-[1px] bg-[#1b1916]/80" />
            <div className="h-1.5 w-1/2 rounded-[1px] bg-[#1b1916]/50" />
            <div className="h-1.5 w-2/3 rounded-[1px] bg-[#1b1916]/30" />
          </div>
          <div className="flex flex-col items-center justify-center rounded-[2px] border border-[#1b1916]">
            <div className="size-5 rounded-full border-2 border-[#1b1916]" />
            <div className="mt-0.5 h-1 w-4 rounded-[1px] bg-[#1b1916]/60" />
          </div>
        </div>
      )}
      {id === 'zen-paper' && (
        <div className="flex flex-1 flex-col items-center justify-center px-2 text-center">
          <div className="h-1.5 w-1/3 rounded-[1px] bg-[#1b1916]/40" />
          <div className="mt-1.5 h-2.5 w-4/5 rounded-[1px] bg-[#1b1916]/80" />
          <div className="mt-1 h-1 w-1/2 rounded-[1px] bg-[#1b1916]/35" />
        </div>
      )}
      {id === 'dense-list' && (
        <div className="flex flex-1 flex-col justify-between gap-[1.5px]">
          {[
            'w-11/12',
            'w-4/5',
            'w-full',
            'w-3/4',
            'w-5/6',
            'w-2/3',
            'w-11/12',
            'w-3/5',
          ].map((width, idx) => (
            <div
              key={idx}
              className={cn(
                'flex items-center gap-1 rounded-[1px] px-0.5 py-[1px]',
                idx % 2 === 1 && 'bg-[#1b1916]/[0.06]',
              )}
            >
              <span
                className={cn(
                  'size-[4px] shrink-0 rounded-[0.5px] border border-[#1b1916]',
                  idx % 3 === 0 && 'bg-[#1b1916]',
                )}
              />
              <div
                className={cn(
                  'h-[3px] rounded-[1px]',
                  width,
                  idx % 2 === 0 ? 'bg-[#1b1916]/75' : 'bg-[#1b1916]/45',
                )}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ThemePreview({ id, src }: { id: BoardThemeId; src: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[6px] border border-[var(--line-strong)] bg-[#f4f2ec] transition-transform duration-[220ms] ease-[var(--ease-out)] group-hover:-translate-y-0.5">
      {failed ? (
        <FallbackPreview id={id} />
      ) : (
        <>
          {!loaded && <div className="ui-skeleton absolute inset-0 rounded-none" aria-hidden />}
          <img
            src={src}
            alt={translate('boardTheme.previewAlt', { id })}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={cn(
              'h-full w-full object-cover transition-opacity duration-[260ms] ease-[var(--ease-out)]',
              loaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        </>
      )}
    </div>
  );
}

function ThemeGrid({
  selected,
  busy,
  version,
  deviceId,
  label,
  onSelect,
}: {
  selected: BoardThemeId;
  busy: boolean;
  version: string;
  deviceId?: string;
  label: string;
  onSelect: (id: BoardThemeId) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label={label}>
      {BOARD_THEMES.map((t) => {
        const active = selected === t.id;
        const src = `/api/v2/devices/preview.png?theme=${t.id}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''}&scale=1&v=${encodeURIComponent(version)}`;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={busy}
            onClick={() => onSelect(t.id)}
            className={cn(
              'group flex flex-col gap-2 rounded-[10px] border p-2 text-left transition-[border-color,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)]',
              active
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/55'
                : 'border-[var(--line)] bg-[var(--card-2)] hover:border-[var(--line-strong)]',
            )}
          >
            <ThemePreview key={src} id={t.id} src={src} />
            <div className="flex items-center justify-between gap-1.5 px-0.5">
              <span className="truncate text-[12.5px] font-semibold text-[var(--fg)]">
                {t.name}
              </span>
              {active && (
                <span className="check-badge-pop inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)]">
                  <Check className="size-2.5 stroke-[3]" />
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function DeviceThemePicker() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const devices = useDevices();
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hasExpanded, setHasExpanded] = useState(false);
  const [previewRev, setPreviewRev] = useState('1');
  const [targetDeviceId, setTargetDeviceId] = useState<string>('__global__');

  const defaultTheme = normalizeBoardTheme(settings.data?.settings?.['board_theme']);
  const deviceList: Device[] = devices.data?.devices ?? [];
  const selectedDevice =
    targetDeviceId === '__global__' ? undefined : deviceList.find((d) => d.id === targetDeviceId);
  const activeTheme: BoardThemeId = selectedDevice
    ? normalizeBoardTheme(selectedDevice.theme || selectedDevice.effective_theme || defaultTheme)
    : defaultTheme;
  const activeThemeLabel =
    BOARD_THEMES.find((bt) => bt.id === activeTheme)?.name ?? activeTheme;

  const choose = async (theme: BoardThemeId) => {
    if (busy || theme === activeTheme) return;
    setBusy(true);
    try {
      if (selectedDevice) {
        await api.setDeviceTheme(selectedDevice.id, theme);
        toast.success(
          t('boardTheme.switchedDevice', {
            name: selectedDevice.name,
            theme: BOARD_THEMES.find((bt) => bt.id === theme)?.name ?? theme,
          }),
        );
      } else {
        await api.updateSettings({ board_theme: theme });
        toast.success(
          t('boardTheme.switchedGlobal', {
            theme: BOARD_THEMES.find((bt) => bt.id === theme)?.name ?? theme,
          }),
        );
      }
      setPreviewRev((n) => String(Number(n) + 1));
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.settings }),
        client.invalidateQueries({ queryKey: keys.devices }),
      ]);
    } catch (err) {
      toast.error(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="board-theme">
      <Panel>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded((prev) => {
              const next = !prev;
              if (next) setHasExpanded(true);
              return next;
            });
          }}
          className="flex min-h-12 w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-2)]/60"
        >
          <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold text-[var(--fg)]">
            <Monitor className="size-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate">{t('boardTheme.heading')}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <Badge variant="subtle">{activeThemeLabel}</Badge>
            <ChevronRight
              className={cn(
                'size-4 text-[var(--muted)] transition-transform duration-[220ms] ease-[var(--ease-out)]',
                expanded && 'rotate-90',
              )}
            />
          </span>
        </button>

        <Collapsible open={expanded}>
          <div className="space-y-3 border-t border-[var(--line-2)] p-3.5">
            <div
              className="flex flex-wrap items-center gap-1"
              role="tablist"
              aria-label={t('boardTheme.scopeAria')}
            >
              <button
                type="button"
                role="tab"
                aria-selected={targetDeviceId === '__global__'}
                onClick={() => setTargetDeviceId('__global__')}
                className={cn(
                  'rounded-[5px] border px-2 py-0.5 text-[11px] font-medium transition-colors',
                  targetDeviceId === '__global__'
                    ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--ink-fg)]'
                    : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                )}
              >
                {t('boardTheme.globalDefault')}
              </button>
              {deviceList.map((dev) => (
                <button
                  key={dev.id}
                  type="button"
                  role="tab"
                  aria-selected={targetDeviceId === dev.id}
                  onClick={() => setTargetDeviceId(dev.id)}
                  className={cn(
                    'rounded-[5px] border px-2 py-0.5 text-[11px] font-medium transition-colors',
                    targetDeviceId === dev.id
                      ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--ink-fg)]'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--fg-2)]',
                  )}
                >
                  {dev.name}
                </button>
              ))}
            </div>

            {hasExpanded && (
              <ThemeGrid
                label={
                  selectedDevice
                    ? t('boardTheme.deviceLabel', { name: selectedDevice.name })
                    : t('boardTheme.globalLabel')
                }
                selected={activeTheme}
                busy={busy}
                version={`${previewRev}-${locale}`}
                deviceId={selectedDevice?.id}
                onSelect={(id) => void choose(id)}
              />
            )}
          </div>
        </Collapsible>
      </Panel>
    </section>
  );
}
