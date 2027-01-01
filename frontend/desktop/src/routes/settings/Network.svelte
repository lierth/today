<script lang="ts">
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

  const s = $derived(data.settings);
  const proxyOn = $derived(s['proxy_mode'] === 'on');
  const currentPort = $derived(data.listen_port ?? '');
  const activeMode = $derived(data.backend_mode === 'remote' ? 'remote' : 'local');

  let error = $state('');
  let port = $derived(currentPort);
  let portBusy = $state(false);
  let portError = $state('');

  // Dual-mode backend state
  let modeChoice = $state<'local' | 'remote'>('local');
  let remoteUrl = $state('');
  let remoteUsername = $state('');
  let remotePassword = $state('');
  let modeSynced = $state(false);
  let testBusy = $state(false);
  let modeBusy = $state(false);
  let modeNotice = $state('');
  let modeError = $state('');
  let needsRestart = $state(false);
  let restartBusy = $state(false);

  async function restartAppNow() {
    if (restartBusy) return;
    restartBusy = true;
    try {
      await Panel.restartApp();
    } catch (err) {
      modeError = err instanceof Error ? err.message : String(err);
      restartBusy = false;
    }
  }

  $effect(() => {
    if (!modeSynced) {
      modeChoice = activeMode;
      remoteUrl = data.remote_url ?? '';
      remoteUsername = data.remote_username ?? '';
      modeSynced = true;
    }
  });

  async function testConnection() {
    const url = remoteUrl.trim();
    if (!url || testBusy) {
      modeError = $t('common.remoteUrlRequired');
      return;
    }
    testBusy = true;
    modeError = '';
    modeNotice = '';
    try {
      const res = await Panel.testBackendConnection(url, remoteUsername.trim(), remotePassword);
      if (res.ok) {
        modeNotice =
          res.message ||
          (res.version
            ? $t('common.connectSuccessVer', { ver: res.version })
            : $t('common.connectSuccess'));
      } else {
        modeError = res.message || $t('common.connectFailed');
      }
    } catch (err) {
      modeError = err instanceof Error ? err.message : String(err);
    } finally {
      testBusy = false;
    }
  }

  async function saveBackendMode(event: SubmitEvent) {
    event.preventDefault();
    if (modeBusy) return;
    if (modeChoice === 'remote' && !remoteUrl.trim()) {
      modeError = $t('common.remoteUrlRequired');
      return;
    }
    modeBusy = true;
    modeError = '';
    modeNotice = '';
    try {
      const res = await Panel.setBackendMode(
        modeChoice,
        modeChoice === 'remote' ? remoteUrl.trim() : '',
        modeChoice === 'remote' ? remoteUsername.trim() : '',
        modeChoice === 'remote' ? remotePassword : '',
      );
      if (res.ok) {
        remotePassword = '';
        needsRestart = Boolean(res.needs_restart);
        modeNotice =
          res.message ||
          (res.needs_restart ? $t('network.savedRestartHint') : $t('network.savedSwitched'));
        await reload();
      } else {
        modeError = res.message || $t('network.switchFailed');
      }
    } catch (err) {
      modeError = err instanceof Error ? err.message : String(err);
    } finally {
      modeBusy = false;
    }
  }

  async function openHelp() {
    error = '';
    try {
      await Panel.localNetworkHelp();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function applyPort(event: SubmitEvent) {
    event.preventDefault();
    const next = port.trim();
    if (!next || portBusy) return;
    portBusy = true;
    portError = '';
    try {
      await Panel.setListenPort(next);
      await reload();
    } catch (err) {
      portError = err instanceof Error ? err.message : String(err);
    } finally {
      portBusy = false;
    }
  }
</script>

<div class="stack">
  <Toast
    message={error || portError || modeError || modeNotice}
    tone={error || portError || modeError ? 'error' : 'status'}
    onclose={() => {
      error = '';
      portError = '';
      modeError = '';
    }}
  />

  <Card title={$t('network.cardBackend')}>
    <form class="mode-form" onsubmit={saveBackendMode}>
      <div class="mode-row">
        <span class="mode-label">{$t('network.runMode')}</span>
        <div class="mode-seg" role="radiogroup" aria-label={$t('network.runModeAria')}>
          <span
            class="mode-thumb"
            aria-hidden="true"
            style:transform={`translate3d(${modeChoice === 'remote' ? 100 : 0}%, 0, 0)`}
          ></span>
          <button
            type="button"
            role="radio"
            aria-checked={modeChoice === 'local'}
            class:active={modeChoice === 'local'}
            onclick={() => (modeChoice = 'local')}
          >
            {$t('common.localMode')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={modeChoice === 'remote'}
            class:active={modeChoice === 'remote'}
            onclick={() => (modeChoice = 'remote')}
          >
            {$t('common.remoteMode')}
          </button>
        </div>
      </div>

      <div
        class="expand-collapse"
        data-open={modeChoice === 'remote' ? 'true' : 'false'}
        inert={modeChoice !== 'remote'}
      >
        <div>
          <div class="remote-fields">
            <label class="field-row">
              <span>{$t('common.backendUrl')}</span>
              <input
                type="url"
                aria-label={$t('network.remoteUrlAria')}
                autocomplete="off"
                placeholder="https://today.example.com"
                bind:value={remoteUrl}
              />
            </label>
            <label class="field-row">
              <span>{$t('common.username')}</span>
              <input
                type="text"
                aria-label={$t('network.remoteUserAria')}
                autocomplete="username"
                placeholder={$t('network.remoteUserPlaceholder')}
                bind:value={remoteUsername}
              />
            </label>
            <label class="field-row">
              <span>{$t('network.accessPassword')}</span>
              <input
                type="password"
                aria-label={$t('network.accessPasswordAria')}
                autocomplete="current-password"
                placeholder={data.remote_token_set || (activeMode === 'remote' && data.remote_connected)
                  ? $t('network.accessPasswordSaved')
                  : $t('network.accessPasswordPlaceholder')}
                bind:value={remotePassword}
              />
            </label>
          </div>
        </div>
      </div>

      <div class="mode-footer">
        <span class="mode-status">
          <Dot
            tone={activeMode === 'remote' ? (data.remote_connected ? 'ok' : 'bad') : 'ok'}
            label={activeMode === 'remote'
              ? data.remote_connected
                ? $t('network.connected')
                : $t('network.disconnected')
              : $t('network.runningLocally')}
          />
          <span>
            {activeMode === 'remote'
              ? data.remote_connected
                ? data.remote_username
                  ? `${data.remote_url || $t('network.connected')} · @${data.remote_username} · ${data.remote_is_admin ? $t('common.admin') : $t('common.member')}`
                  : data.remote_url || $t('network.connected')
                : data.remote_error || $t('network.disconnected')
              : $t('network.runningOnMac')}
          </span>
        </span>
        <div class="mode-actions">
          {#if needsRestart}
            <button type="button" class="btn" disabled={restartBusy} onclick={restartAppNow}>
              {restartBusy ? $t('common.restarting') : $t('common.restartNow')}
            </button>
          {/if}
          {#if modeChoice === 'remote'}
            <button
              type="button"
              class="btn"
              disabled={testBusy || modeBusy || !remoteUrl.trim()}
              onclick={testConnection}
            >
              {testBusy ? $t('common.testing') : $t('common.testConnection')}
            </button>
          {/if}
          <button type="submit" class="btn primary" disabled={modeBusy || testBusy}>
            {modeBusy ? $t('common.switching') : $t('network.saveAndSwitch')}
          </button>
        </div>
      </div>
    </form>
  </Card>

  {#if activeMode === 'local'}
    <Card title={$t('network.cardLocalServer')}>
      <Row label={$t('network.port')} hint={data.listen_note ? $t('network.portInUseHint') : ''}>
        <form class="port-form" onsubmit={applyPort}>
          <input
            type="text"
            aria-label={$t('network.portAria')}
            autocomplete="off"
            placeholder="18680"
            bind:value={port}
          />
          <button type="submit" class="btn" disabled={portBusy || port.trim() === currentPort}>
            {portBusy ? $t('common.switching') : $t('common.apply')}
          </button>
        </form>
      </Row>
      <Row label={$t('network.localNetPerm')}>
        <div class="inline-status">
          <Dot
            tone={data.local_net === 'ok' ? 'ok' : 'warn'}
            label={data.local_net === 'ok' ? $t('network.allowed') : $t('network.notAllowed')}
          />
          <span class="status-text">{data.local_net === 'ok' ? $t('network.allowed') : $t('network.notAllowed')}</span>
          {#if data.local_net !== 'ok'}
            <button type="button" class="btn" onclick={() => openHelp()}>{$t('network.openSettings')}</button>
          {/if}
        </div>
      </Row>
    </Card>
    <Card title={$t('network.cardProxy')}>
      <Row label={$t('network.enableProxy')}>
        <div class="inline-status">
          <span class="status-text">{data.proxy_summary || $t('network.direct')}</span>
          <Toggle
            checked={proxyOn}
            label={$t('network.enableProxy')}
            onchange={(v) => save('proxy_mode', v ? 'on' : 'off')}
          />
        </div>
      </Row>
      <div class="expand-collapse" data-open={proxyOn ? 'true' : 'false'} inert={!proxyOn}>
        <div>
          <Row label={$t('network.proxyAddr')}>
            <input
              type="text"
              aria-label={$t('network.proxyAddr')}
              value={s['proxy_url'] ?? ''}
              placeholder="http://127.0.0.1:7890"
              onchange={(e) => save('proxy_url', e.currentTarget.value)}
            />
          </Row>
        </div>
      </div>
    </Card>
  {/if}
</div>

<style>
  input {
    max-width: 260px;
  }
  .mode-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-top: 1px solid var(--line-2);
  }
  .mode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .mode-label {
    font-size: var(--size-body);
    font-weight: 500;
    color: var(--fg);
  }
  .mode-seg {
    position: relative;
    display: grid;
    grid-template-columns: repeat(2, minmax(84px, 1fr));
    padding: 2px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--pill);
  }
  .mode-thumb {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: 2px;
    width: calc((100% - 4px) / 2);
    border-radius: 6px;
    background: var(--thumb);
    box-shadow: var(--shadow-thumb);
    pointer-events: none;
    transition: transform var(--dur-seg, 300ms) var(--ease-out, ease);
  }
  .mode-seg button {
    position: relative;
    z-index: 1;
    height: 24px;
    padding: 0 12px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: color var(--dur-fast, 180ms) var(--ease-out, ease);
  }
  .mode-seg button:hover:not(.active) {
    color: var(--fg);
  }
  .mode-seg button.active {
    color: var(--fg);
    font-weight: 600;
  }
  .remote-fields {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--line-2);
    border-radius: var(--radius-md);
    background: var(--card-2);
  }
  .field-row {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--fg-2);
  }
  .field-row input {
    max-width: none;
    width: 100%;
  }
  .mode-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--line-2);
  }
  .mode-status,
  .inline-status {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    color: var(--muted);
  }
  .status-text {
    font-size: 12px;
    color: var(--muted);
  }
  .mode-actions {
    display: flex;
    gap: 6px;
  }
  .port-form {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }
  .port-form input {
    width: 104px;
    font-variant-numeric: tabular-nums;
  }
</style>
