<script lang="ts">
  /**
   * Devices: macOS host LAN display discovery and 6-digit pairing.
   * Ongoing device management and e-ink themes live in the embedded workspace.
   */
  import { onMount, tick } from 'svelte';
  import { Panel, type Board, type SettingsView } from '../../mygo';
  import Card from '../../lib/ui/Card.svelte';
  import Toast from '../../lib/ui/Toast.svelte';
  import { t } from '../../lib/i18n';

  interface Props {
    data: SettingsView;
    reload: () => void | Promise<void>;
  }
  let { data, reload }: Props = $props();

  let busy = $state(false);
  let error = $state('');
  let nearby = $state<Board[]>([]);
  let scanning = $state(false);
  let scanError = $state('');
  let selected = $state<Board | null>(null);
  let pairCode = $state('');
  let pairName = $state('');
  let codeInput = $state<HTMLInputElement | undefined>();
  const isRemote = $derived(data.backend_mode === 'remote');
  const available = $derived(
    nearby.filter((board) => board.pairable || !data.devices.some((d) => d.id === board.id)),
  );

  async function discover() {
    if (isRemote || scanning || busy) return;
    scanning = true;
    try {
      nearby = await Panel.discoverBoards();
      scanError = '';
    } catch (err) {
      scanError = err instanceof Error ? err.message : String(err);
    } finally {
      scanning = false;
    }
  }

  async function openWorkspaceDevices() {
    error = '';
    try {
      await Panel.openPage('/settings#devices');
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  onMount(() => {
    const timer = setInterval(() => {
      if (busy) return;
      void reload();
    }, 3000);
    return () => clearInterval(timer);
  });

  async function choose(board: Board) {
    selected = board;
    pairCode = '';
    pairName = data.devices.find((device) => device.id === board.id)?.name ?? '';
    error = '';
    await tick();
    codeInput?.focus();
  }

  async function pair(event: SubmitEvent) {
    event.preventDefault();
    const board = selected;
    if (!board || !/^[0-9]{6}$/.test(pairCode) || busy) return;
    busy = true;
    error = '';
    try {
      await Panel.pairBoard(board.id, pairCode, pairName.trim());
      nearby = nearby.filter((item) => item.id !== board.id);
      selected = null;
      pairCode = '';
      await reload();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<fieldset class="stack" disabled={busy} aria-busy={busy}>
  <Toast
    message={error || scanError}
    tone="error"
    onclose={() => {
      error = '';
      scanError = '';
    }}
  />

  {#if !isRemote}
    <Card>
      <div class="discovery-head">
        <h2>{$t('devices.nearbyDisplays')}</h2>
        <button
          type="button"
          class="btn plain"
          class:is-scanning={scanning}
          disabled={scanning}
          onclick={discover}
        >
          {scanning ? $t('devices.searching') : $t('common.refresh')}
        </button>
      </div>
      {#each available as board (board.id)}
        <div class="nearby">
          <span class="name">{board.name}</span>
          {#if board.pairable}<button class="btn" type="button" onclick={() => choose(board)}>
              {$t('devices.connect')}
            </button>
          {:else}<span class="state">{$t('devices.pairedRepairHint')}</span>{/if}
        </div>
        <div
          class="expand-collapse"
          data-open={selected?.id === board.id ? 'true' : 'false'}
          inert={selected?.id !== board.id}
        >
          <div>
            <form class="form pairing-form" onsubmit={pair}>
              <label>
                {$t('devices.codeLabel')} <input
                  bind:this={codeInput}
                  aria-label={$t('devices.codeAria')}
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  maxlength="7"
                  pattern={'[0-9]{6}'}
                  required
                  placeholder={$t('devices.codePlaceholder')}
                  value={pairCode}
                  oninput={(event) =>
                    (pairCode = event.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
                />
              </label>
              <label>
                {$t('devices.nameLabel')} <input bind:value={pairName} maxlength="40" placeholder={board.name} />
              </label>
              <div class="form-actions">
                <button class="btn primary" type="submit" disabled={!/^[0-9]{6}$/.test(pairCode)}>
                  {busy ? $t('devices.pairing') : $t('devices.pair')}
                </button>
                <button type="button" class="btn plain" onclick={() => (selected = null)}>
                  {$t('common.cancel')}
                </button>
              </div>
            </form>
          </div>
        </div>
      {/each}
      {#if !available.length}
        {#if scanning}
          <div class="sk-nearby" role="status" aria-label={$t('devices.scanningAria')}>
            {#each [0, 1] as i (i)}
              <div class="nearby">
                <span class="ui-skeleton sk-board-name" class:short={i === 1}></span>
                <span class="ui-skeleton sk-board-btn"></span>
              </div>
            {/each}
          </div>
        {:else}
          <div class="empty-block">
            <p class="empty">{$t('devices.noNearby')}</p>
            <p class="empty-hint">{$t('devices.emptyHint')}</p>
          </div>
        {/if}
      {/if}
      <p class="boundary-note">{$t('devices.pairBoundaryHint')}</p>
    </Card>
  {/if}

  <Card>
    <div class="remote-add-row">
      <div class="remote-add-text">
        <span class="remote-add-label">{$t('devices.webManageDesc')}</span>
        {#if isRemote}
          <p class="remote-add-sub">{$t('devices.remoteAddSub')}</p>
        {/if}
      </div>
      <button type="button" class="btn primary" onclick={() => void openWorkspaceDevices()}>
        {$t('devices.openWorkspaceDevices')}
      </button>
    </div>
  </Card>
</fieldset>

<style>
  .stack {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .remote-add-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
  }
  .remote-add-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .remote-add-label {
    font-size: var(--size-body);
    color: var(--fg-2);
  }
  .remote-add-sub {
    margin: 0;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--muted);
  }
  .discovery-head,
  .nearby {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px 10px 14px;
  }
  .discovery-head h2 {
    margin: 0;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.05em;
  }
  .nearby {
    border-top: 1px solid var(--line-2);
    min-height: 48px;
  }
  .is-scanning {
    animation: scan-pulse 1.2s var(--ease-out) infinite;
  }
  @keyframes scan-pulse {
    0%,
    100% {
      opacity: 0.55;
    }
    50% {
      opacity: 1;
    }
  }
  .pairing-form {
    border-top: 1px solid var(--line-2);
    background: var(--card-2);
  }
  .name {
    overflow-wrap: anywhere;
    font-weight: 500;
  }
  .state {
    flex: none;
    margin-left: auto;
    font-size: 11.5px;
    color: var(--muted);
  }
  .empty-block {
    padding: 18px 14px 14px;
    text-align: center;
  }
  .empty {
    margin: 0;
    color: var(--muted);
    font-size: 12px;
  }
  .empty-hint {
    margin: 6px auto 0;
    max-width: 420px;
    color: var(--muted);
    font-size: 11.5px;
    line-height: 1.5;
    opacity: 0.88;
  }
  .boundary-note {
    margin: 0;
    padding: 9px 14px;
    border-top: 1px solid var(--line-2);
    background: var(--card-2);
    color: var(--muted);
    font-size: 11.5px;
    line-height: 1.45;
  }
  .sk-board-name {
    width: 128px;
    height: 12px;
    border-radius: 4px;
  }
  .sk-board-name.short {
    width: 96px;
  }
  .sk-board-btn {
    width: 52px;
    height: 26px;
    border-radius: var(--radius-control);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
  }
  .form label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--fg-2);
  }
  .form input {
    flex: 1;
  }
  .form-actions {
    display: flex;
    gap: 6px;
  }
</style>
