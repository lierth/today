<script lang="ts">
  import BrandMark from '../../BrandMark.svelte';
  import Card from '../../lib/ui/Card.svelte';
  import Dot from '../../lib/ui/Dot.svelte';
  import Row from '../../lib/ui/Row.svelte';
  import Toast from '../../lib/ui/Toast.svelte';
  import Toggle from '../../lib/ui/Toggle.svelte';
  import { t } from '../../lib/i18n';
  import { Panel, type SettingsView } from '../../mygo';

  interface Props {
    data: SettingsView;
    save: (key: string, value: string) => void | Promise<void>;
    reload: () => void | Promise<void>;
  }
  let { data, save, reload }: Props = $props();

  const UPGRADE_CMD = 'docker compose pull && docker compose up -d';

  let error = $state('');
  let notice = $state('');
  let busy = $state(false);
  let installing = $state(false);
  let feedDraft = $state('');
  let feedSynced = $state(false);
  let copiedCmd = $state(false);
  let copiedPath = $state(false);

  const update = $derived(data.update);
  const s = $derived(data.settings);
  const isRemote = $derived(data.backend_mode === 'remote');
  const newer = $derived(update.latest !== '' && update.latest !== data.version);
  const canAutoUpdate = $derived(update.auto_update);
  const autoCheckOn = $derived(s['update_auto_check'] !== 'false');
  const autoDownloadOn = $derived(s['update_auto_download'] === 'true');
  const isChecking = $derived(busy || update.state === 'checking');
  const isDownloading = $derived(update.state === 'downloading');
  const isVerifying = $derived(update.state === 'verifying');
  const isInstalling = $derived(installing || update.state === 'installing');
  const isBusyUpdate = $derived(isChecking || isDownloading || isVerifying || isInstalling);
  const progressPct = $derived(Math.min(100, Math.max(0, Math.round(update.progress ?? 0))));
  const defaultFeed = $derived(
    update.default_feed || 'https://api.github.com/repos/lierth/today/releases/latest',
  );
  const primaryLabel = $derived(
    isChecking
      ? $t('about.checking')
      : isDownloading
        ? $t('about.downloading')
        : isVerifying
          ? $t('about.verifying')
          : isInstalling
            ? $t('about.installing')
            : update.ready
              ? $t('about.installRestart')
              : $t('about.checkUpdate'),
  );
  const statusHint = $derived(
    isChecking ? $t('about.checkingHint') : (update.status || $t('about.neverChecked')).replace(/…|\.{3,}/g, ''),
  );
  const repoUrl = $derived(data.source_url || 'https://github.com/lierth/today');
  const repoLabel = $derived(
    repoUrl.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '') || repoUrl,
  );
  const shortDataRoot = $derived(
    (data.data_root || '').replace(/^\/Users\/[^/]+(?=\/|$)/, '~'),
  );

  $effect(() => {
    if (!feedSynced) {
      feedDraft = s['update_feed'] ?? '';
      feedSynced = true;
    }
  });

  function showNotice(msg: string) {
    notice = msg;
    setTimeout(() => {
      if (notice === msg) notice = '';
    }, 2600);
  }

  async function check() {
    busy = true;
    error = '';
    try {
      await Panel.checkUpdate();
      await reload();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function download() {
    error = '';
    try {
      await Panel.downloadUpdate();
      setTimeout(() => void reload(), 1000);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function installAndRestart() {
    if (installing) return;
    installing = true;
    error = '';
    try {
      await Panel.installAndRestart();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      installing = false;
    }
  }

  async function openRelease() {
    if (!update.url) return;
    error = '';
    try {
      await Panel.openURL(update.url);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function openRemoteRelease() {
    if (!update.remote_url) return;
    error = '';
    try {
      await Panel.openURL(update.remote_url);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function saveFeed() {
    error = '';
    try {
      await save('update_feed', feedDraft.trim());
      showNotice($t('about.feedSaved'));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function resetFeed() {
    feedDraft = defaultFeed;
    error = '';
    try {
      await save('update_feed', defaultFeed);
      showNotice($t('about.feedReset'));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function copyUpgradeCmd() {
    error = '';
    try {
      await Panel.copyText(UPGRADE_CMD);
      copiedCmd = true;
      showNotice($t('about.cmdCopied'));
      setTimeout(() => (copiedCmd = false), 2200);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  function handlePrimaryAction() {
    if (isBusyUpdate) return;
    if (update.ready) {
      void installAndRestart();
    } else {
      void check();
    }
  }

  async function openRepo() {
    error = '';
    try {
      await Panel.openURL(repoUrl);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function copyDataRoot() {
    if (!data.data_root) return;
    error = '';
    try {
      await Panel.copyText(data.data_root);
      copiedPath = true;
      showNotice($t('common.copied'));
      setTimeout(() => (copiedPath = false), 2200);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  $effect(() => {
    if (!isBusyUpdate) return;
    const timer = setInterval(() => void reload(), 1000);
    return () => clearInterval(timer);
  });
</script>

<div class="stack">
  <Toast
    message={error || notice}
    tone={error ? 'error' : 'status'}
    onclose={() => {
      error = '';
    }}
  />

  <div class="hero">
    <BrandMark size={42} />
    <div class="about">
      <div class="name-row">
        <span class="name">Today</span>
        <span class="mode-pill">
          <Dot tone={isRemote ? 'warn' : 'ok'} label={isRemote ? $t('common.remoteMode') : $t('common.localMode')} />
          <span>{isRemote ? $t('common.remoteMode') : $t('common.localMode')}</span>
        </span>
      </div>
      <div class="version">
        v{data.version}{#if data.dev}
          · {$t('about.devBuild')}{/if}
      </div>
    </div>
    <span class="grow"></span>
    <button
      type="button"
      class="btn"
      class:primary={update.ready && !isBusyUpdate}
      onclick={handlePrimaryAction}
      disabled={isBusyUpdate}
    >
      {primaryLabel}
    </button>
  </div>

  <Card title={$t('about.cardUpdate')}>
    <Row label={$t('about.lastCheck')} hint={statusHint} stacked>
      {#if update.last_check}
        <span class="latest">{update.last_check}</span>
      {/if}
    </Row>

    {#if newer && !update.ready}
      <Row
        label={$t('about.newVersion', { version: update.latest })}
        hint={canAutoUpdate
          ? isDownloading
            ? $t('about.downloadingPct', { pct: progressPct })
            : $t('about.readyHint')
          : $t('about.unsignedHint')}
        stacked
      >
        {#if canAutoUpdate}
          <button type="button" class="btn primary" onclick={download} disabled={isDownloading}>
            {isDownloading ? $t('about.downloading') : $t('about.download')}
          </button>
        {:else}
          <button type="button" class="btn primary" onclick={openRelease} disabled={!update.url}>
            {$t('about.openDownloadPage')}
          </button>
        {/if}
      </Row>
      {#if isDownloading}
        <div class="progress-wrap" aria-label={$t('about.downloadProgress')}>
          <div
            class="progress-bar"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progressPct}
          >
            <span style:width={`${progressPct}%`}></span>
          </div>
          <span class="progress-pct">{progressPct}%</span>
        </div>
      {/if}
    {/if}

    {#if update.ready}
      <Row label={$t('about.updateReady')} stacked>
        <button
          type="button"
          class="btn primary"
          onclick={() => void installAndRestart()}
          disabled={installing}
        >
          {installing ? $t('common.restarting') : $t('about.installNow')}
        </button>
      </Row>
    {/if}

    <Row label={$t('about.autoCheck')}>
      <Toggle
        checked={autoCheckOn}
        label={$t('about.autoCheck')}
        onchange={(v) => save('update_auto_check', String(v))}
      />
    </Row>

    <Row label={$t('about.autoDownload')}>
      {#if canAutoUpdate}
        <Toggle
          checked={autoDownloadOn}
          label={$t('about.autoDownload')}
          onchange={(v) => save('update_auto_download', String(v))}
        />
      {:else}
        <span class="unavailable-text">{$t('about.unsignedUnavailable')}</span>
      {/if}
    </Row>

    <div class="feed-block">
      <div class="feed-head">
        <span class="feed-label">{$t('about.updateFeed')}</span>
      </div>
      <div class="feed-controls">
        <input
          type="text"
          aria-label={$t('about.updateFeed')}
          bind:value={feedDraft}
          placeholder={defaultFeed}
          autocomplete="off"
          spellcheck="false"
        />
        <button type="button" class="btn" onclick={() => void saveFeed()}>{$t('common.save')}</button>
        <button type="button" class="btn plain" onclick={() => void resetFeed()}>{$t('about.resetDefault')}</button>
      </div>
    </div>
  </Card>

  {#if isRemote && Boolean(data.remote_is_admin)}
    <Card title={$t('about.cardRemoteServer')}>
      <Row
        label={$t('about.serverVersion')}
        hint={update.remote_status ||
          (update.remote_has_update
            ? $t('about.remoteHasUpdate', { version: update.remote_latest ?? '' })
            : $t('about.remoteConnectedHint'))}
        stacked
      >
        <span class="remote-ver">
          {update.remote_version ? `v${update.remote_version}` : $t('common.unknown')}
        </span>
      </Row>
      {#if update.remote_has_update && update.remote_url}
        <Row label={$t('about.remoteHasUpdate', { version: update.remote_latest || '' })} hint={$t('about.viewReleaseNotes')}>
          <button type="button" class="btn" onclick={() => void openRemoteRelease()}>
            {$t('about.viewNotes')}
          </button>
        </Row>
      {/if}
      <div class="cmd-block">
        <div class="feed-head">
          <span class="feed-label">{$t('about.dockerUpgradeCmd')}</span>
        </div>
        <div class="cmd-row">
          <code class="cmd-code">{UPGRADE_CMD}</code>
          <button type="button" class="btn" onclick={() => void copyUpgradeCmd()}>
            {copiedCmd ? $t('common.copied') : $t('about.copyCmd')}
          </button>
        </div>
      </div>
    </Card>
  {/if}

  <Card title={$t('about.cardAbout')}>
    <Row label={$t('about.repo')}>
      <button
        type="button"
        class="action-chip"
        aria-label={$t('about.openRepoAria', { repo: repoLabel })}
        onclick={() => void openRepo()}
      >
        <span>{repoLabel}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true" class="chip-icon">
          <path d="M6 3.5h6.5V10M12.5 3.5 4 12" />
        </svg>
      </button>
    </Row>
    {#if !isRemote && data.data_root}
      <Row label={$t('about.localData')}>
        <button
          type="button"
          class="action-chip mono"
          aria-label={$t('about.copyLocalDataAria')}
          onclick={() => void copyDataRoot()}
        >
          <span class="chip-text">{copiedPath ? $t('common.copied') : shortDataRoot}</span>
          {#if copiedPath}
            <svg viewBox="0 0 16 16" aria-hidden="true" class="chip-icon ok">
              <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
            </svg>
          {:else}
            <svg viewBox="0 0 16 16" aria-hidden="true" class="chip-icon">
              <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" />
              <path d="M3 10.5v-6A1.5 1.5 0 0 1 4.5 3h6" />
            </svg>
          {/if}
        </button>
      </Row>
    {/if}
  </Card>
</div>

<style>
  .hero {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 2px 4px 2px;
  }
  .about {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .name-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .mode-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 20px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--surface);
    font-size: 10.5px;
    font-weight: 600;
    color: var(--fg-2);
    white-space: nowrap;
  }
  .version {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .grow {
    flex: 1;
  }
  .latest,
  .remote-ver {
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .progress-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px 12px;
  }
  .progress-bar {
    flex: 1;
    height: 6px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--surface-2);
  }
  .progress-bar span {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width 300ms var(--ease-out);
  }
  .progress-pct {
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    font-weight: 700;
    color: var(--fg-2);
    font-variant-numeric: tabular-nums;
    width: 34px;
    text-align: right;
  }
  .feed-block,
  .cmd-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 14px 12px;
    border-top: 1px solid var(--line-2);
  }
  .feed-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .feed-label {
    font-size: var(--size-body);
    font-weight: 500;
    color: var(--fg);
  }
  .feed-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .feed-controls input {
    flex: 1;
    min-width: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
  }
  .cmd-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .cmd-code {
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--surface-2);
    color: var(--fg);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    overflow-wrap: anywhere;
    user-select: text;
    cursor: text;
  }
  .unavailable-text {
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
  }
  .action-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    height: 26px;
    padding: 0 9px;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--surface-2);
    color: var(--fg-2);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition:
      border-color var(--dur-color) var(--ease),
      background var(--dur-color) var(--ease),
      color var(--dur-color) var(--ease);
  }
  .action-chip:hover {
    border-color: var(--line-strong);
    background: var(--card-2);
    color: var(--fg);
  }
  .action-chip.mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
  }
  .chip-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chip-icon {
    width: 12px;
    height: 12px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.78;
  }
  .chip-icon.ok {
    color: var(--success, #1b8a5a);
    opacity: 1;
  }
</style>
