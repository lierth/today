<script lang="ts">
  import Card from '../../lib/ui/Card.svelte';
  import Row from '../../lib/ui/Row.svelte';
  import Toggle from '../../lib/ui/Toggle.svelte';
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

  let error = $state('');
  let port = $derived(currentPort);
  let portBusy = $state(false);
  let portError = $state('');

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
  {#if error || portError}<p class="error" role="alert">{error || portError}</p>{/if}
  <Card title="本机服务">
    <Row
      label="端口"
      hint={`当前 ${currentPort}${data.listen_note ? '（原端口被占用，已自动换端口）' : ''}。被别的程序占用时可改；改后旧地址立即失效，显示屏需重新配对。`}
      stacked
    >
      <form class="port-form" onsubmit={applyPort}>
        <input
          type="text"
          aria-label="服务端口"
          autocomplete="off"
          placeholder="8787"
          bind:value={port}
        />
        <button
          type="submit"
          class="btn"
          disabled={portBusy || port.trim() === currentPort}
        >
          {portBusy ? '切换中…' : '应用'}
        </button>
      </form>
    </Row>
  </Card>
  <Card title="外网访问">
    <Row
      label="通过 Tailscale Funnel 对外开放"
      hint={data.funnel_detail || '让不在同一 Wi-Fi 的手机也能打开'}
      stacked
    >
      <Toggle
        checked={s['funnel'] === 'true'}
        label="外网访问"
        disabled={data.dev}
        onchange={(v) => save('funnel', String(v))}
      />
    </Row>
    {#if !data.dev && s['funnel'] === 'true'}
      <Row label={data.funnel === 'on' ? '外网地址' : '需要继续设置'} stacked>
        <button
          type="button"
          class="btn"
          onclick={() => save('funnel_request', String(Date.now()))}
        >
          {data.funnel === 'on' ? '在浏览器打开' : '继续设置'}
        </button>
      </Row>
    {/if}
    <Row
      label="本地网络"
      hint={data.local_net === 'ok'
        ? '已允许，手机可以连入'
        : '被拒绝时手机连不上，需要到系统设置里允许'}
      stacked
    >
      <button type="button" class="btn" onclick={() => openHelp()}>去允许</button>
    </Row>
  </Card>

  <Card title="代理">
    <Row label="走代理" hint="天气预报与检查更新用它">
      <Toggle
        checked={proxyOn}
        label="走代理"
        onchange={(v) => save('proxy_mode', v ? 'on' : 'off')}
      />
    </Row>
    {#if proxyOn}
      <Row label="代理地址" hint="http(s):// 或 socks5://host:port">
        <input
          type="text"
          aria-label="代理地址"
          value={s['proxy_url'] ?? ''}
          placeholder="http://127.0.0.1:7890"
          onchange={(e) => save('proxy_url', e.currentTarget.value)}
        />
      </Row>
    {/if}
    <Row label="当前生效" hint={data.proxy_summary || '直连'} stacked></Row>
  </Card>
</div>

<style>
  input {
    max-width: 220px;
  }
  .port-form {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }
  .port-form input {
    width: 104px;
  }
</style>
