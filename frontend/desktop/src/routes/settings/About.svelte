<script lang="ts">
  import Card from '../../lib/ui/Card.svelte';
  import Row from '../../lib/ui/Row.svelte';
  import { Panel, type SettingsView } from '../../mygo';
  import Snail from '../../Snail.svelte';

  interface Props {
    data: SettingsView;
    save: (key: string, value: string) => void | Promise<void>;
    reload: () => void | Promise<void>;
  }
  let { data, save, reload }: Props = $props();

  let error = $state('');
  let busy = $state(false);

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
    try {
      await Panel.downloadUpdate();
      // The download runs in the background; poll the same read the card shows.
      setTimeout(() => void reload(), 1200);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const update = $derived(data.update);
  const newer = $derived(update.latest !== '' && update.latest !== data.version);
  const canAutoUpdate = $derived(update.auto_update);
  const s = $derived(data.settings);

  async function openRelease() {
    if (!update.url) return;
    error = '';
    try {
      await Panel.openURL(update.url);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  $effect(() => {
    if (!update.updating) return;
    const timer = setInterval(() => void reload(), 1000);
    return () => clearInterval(timer);
  });
</script>

<div class="stack">
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="hero">
    <Snail size={40} />
    <div class="about">
      <div class="name">Today</div>
      <div class="version">
        {data.version}{#if data.dev}
          · 开发版{/if}
      </div>
    </div>
    <span class="grow"></span>
    <button
      type="button"
      class="btn"
      onclick={check}
      disabled={busy || update.updating || update.ready}
    >
      {busy ? '检查中…' : '检查更新'}
    </button>
  </div>

  <Card title="更新">
    <Row label="上次检查" hint={update.status || '还没检查过'} stacked>
      {#if update.last_check}
        <span class="latest">{update.last_check}</span>
      {/if}
    </Row>
    {#if newer && !update.ready}
      <Row
        label="有新版本 {update.latest}"
        hint={canAutoUpdate ? '下载后退出 Today 时安装' : '当前构建未配置更新签名，请手动下载安装'}
        stacked
      >
        {#if canAutoUpdate}
          <button
            type="button"
            class="btn primary"
            onclick={download}
            disabled={update.updating}
          >
            {update.updating ? '下载中…' : '下载'}
          </button>
        {:else}
          <button type="button" class="btn primary" onclick={openRelease} disabled={!update.url}>
            打开下载页
          </button>
        {/if}
      </Row>
    {/if}
    {#if update.ready}
      <Row label="更新已下载" hint="退出 Today 时安装，下次打开就是新版" stacked />
    {/if}
    <Row label="更新源" hint="GitHub Releases 或自建地址">
      <input
        type="text"
        aria-label="更新源"
        value={s['update_feed'] ?? ''}
        placeholder="https://api.github.com/repos/owner/repo/releases/latest"
        onchange={(e) => save('update_feed', e.currentTarget.value)}
      />
    </Row>
    <Row
      label="闲时自动下载"
      hint={canAutoUpdate ? '下载在后台，装在你退出时' : '当前构建需手动下载更新'}
    >
      <button
        type="button"
        class="btn"
        aria-pressed={s['update_auto_download'] === 'true'}
        disabled={!canAutoUpdate}
        onclick={() => save('update_auto_download', String(s['update_auto_download'] !== 'true'))}
      >
        {!canAutoUpdate ? '不可用' : s['update_auto_download'] === 'true' ? '已开启' : '已关闭'}
      </button>
    </Row>
  </Card>

  <Card title="关于">
    <Row label="开源">
      <span class="source-url">
        {data.source_url || 'https://github.com/lierth/today'}
      </span>
    </Row>
    <Row label={data.data_root} hint={data.data_note || '数据库与备份都放在这里'} stacked />
  </Card>
</div>

<style>
  .source-url {
    color: var(--fg-2);
    font-size: 12px;
    overflow-wrap: anywhere;
    user-select: text;
    cursor: text;
  }
  .hero {
    display: flex;
    align-items: center;
    gap: 14px;
    /* The cards below inset their contents by 14 px; the hero matches that so
       the mark and "Today" sit on the same column as the row labels. */
    padding: 2px 14px 0;
  }
  .hero :global(svg) {
    color: var(--fg);
  }
  .name {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: 0.01em;
  }
  .version {
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  /* The version is the label of the product, so the update action lives on the
     hero line instead of a card row that repeats the version a second time. */
  .grow {
    flex: 1;
  }
  .latest {
    font-size: 11.5px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  input {
    width: 360px;
    max-width: 58%;
  }
</style>
