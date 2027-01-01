<script lang="ts">
  import { t } from '../../lib/i18n';
  import Card from '../../lib/ui/Card.svelte';
  import CustomSelect from '../../lib/ui/CustomSelect.svelte';
  import Row from '../../lib/ui/Row.svelte';
  import Toast from '../../lib/ui/Toast.svelte';
  import Toggle from '../../lib/ui/Toggle.svelte';
  import { Panel, type SettingsView } from '../../mygo';

  interface Props {
    data: SettingsView;
    save: (key: string, value: string) => void | Promise<void>;
  }
  let { data, save }: Props = $props();

  const TRAY_OPTIONS = $derived([
    { value: 'icon', label: $t('general.trayIcon') },
    { value: 'progress', label: $t('general.trayProgress') },
    { value: 'next', label: $t('general.trayNext') },
  ]);

  const s = $derived(data.settings);
  const on = (key: string) => s[key] === 'true';
  let error = $state('');

  async function openWorkspaceSettings() {
    error = '';
    try {
      await Panel.openPage('/settings');
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
</script>

<div class="stack">
  <Toast
    message={error}
    tone="error"
    onclose={() => {
      error = '';
    }}
  />

  <Card title={$t('general.cardGeneral')}>
    <Row label={$t('general.openAtLogin')}>
      <Toggle
        checked={on('open_at_login')}
        label={$t('general.openAtLogin')}
        onchange={(v) => save('open_at_login', String(v))}
      />
    </Row>
    <Row label={$t('general.trayMode')}>
      <CustomSelect
        ariaLabel={$t('general.trayMode')}
        value={s['tray_mode'] || 'icon'}
        options={TRAY_OPTIONS}
        minWidth="112px"
        onchange={(v) => save('tray_mode', v)}
      />
    </Row>
    <Row label={$t('general.colorBlind')}>
      <Toggle
        checked={on('color_blind')}
        label={$t('general.colorBlind')}
        onchange={(v) => save('color_blind', String(v))}
      />
    </Row>
  </Card>

  <Card>
    <div class="workspace-link-row">
      <p class="workspace-link-desc">{$t('general.webManagedDesc')}</p>
      <button type="button" class="btn primary" onclick={() => void openWorkspaceSettings()}>
        {$t('general.openWorkspaceSettings')}
      </button>
    </div>
  </Card>
</div>

<style>
  .workspace-link-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
  }
  .workspace-link-desc {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--fg-2);
  }
</style>
