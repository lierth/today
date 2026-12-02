<script lang="ts">
  import Card from '../../lib/ui/Card.svelte';
  import Row from '../../lib/ui/Row.svelte';
  import Toggle from '../../lib/ui/Toggle.svelte';
  import { Panel, type SettingsView } from '../../mygo';

  interface Props {
    data: SettingsView;
    save: (key: string, value: string) => void | Promise<void>;
  }
  let { data, save }: Props = $props();

  const s = $derived(data.settings);
  const on = (key: string) => s[key] === 'true';
  let error = $state('');

  async function openWeatherApi() {
    error = '';
    try {
      await Panel.openURL('https://www.weatherapi.com/signup.aspx');
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function openAmap() {
    error = '';
    try {
      await Panel.openURL('https://console.amap.com/dev/key/app');
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
</script>

<div class="stack">
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <Card>
    <Row label="登录时启动">
      <Toggle
        checked={on('open_at_login')}
        label="登录时启动"
        onchange={(v) => save('open_at_login', String(v))}
      />
    </Row>
    <Row label="菜单栏显示">
      <select
        aria-label="菜单栏显示"
        value={s['tray_mode'] || 'icon'}
        onchange={(e) => save('tray_mode', e.currentTarget.value)}
      >
        <option value="icon">仅图标</option>
        <option value="progress">进度</option>
        <option value="next">下一项</option>
      </select>
    </Row>
    <Row label="时区">
      <select
        aria-label="时区"
        value={s['timezone'] || ''}
        onchange={(e) => save('timezone', e.currentTarget.value)}
      >
        {#each data.zones as zone (zone)}
          <option value={zone}>{zone}</option>
        {/each}
      </select>
    </Row>
    <Row label="自动顺延未完成事项" hint="每日首次打开时">
      <Toggle
        checked={on('auto_carry')}
        label="自动顺延未完成事项"
        onchange={(v) => save('auto_carry', String(v))}
      />
    </Row>
  </Card>

  {#if s['weather_city'] !== undefined}
    <Card title="天气">
      <Row label="默认城市">
        <input
          type="text"
          aria-label="默认城市"
          value={s['weather_city'] ?? ''}
          placeholder="北京"
          onchange={(e) => save('weather_city', e.currentTarget.value)}
        />
      </Row>
      <Row label="高德天气密钥（主）">
        <div class="weather-key">
          <input
            type="text"
            aria-label="高德天气密钥"
            value=""
            placeholder={s['amap_weather_key'] || '粘贴 Web 服务 key'}
            onchange={(e) => save('amap_weather_key', e.currentTarget.value)}
          />
          <button type="button" class="weather-link" onclick={() => void openAmap()}>
            高德控制台
          </button>
        </div>
      </Row>
      <Row label="启用高德天气">
        <Toggle
          checked={s['weather_amap_enabled'] !== 'false'}
          label="启用高德天气"
          onchange={(v) => save('weather_amap_enabled', String(v))}
        />
      </Row>
      <Row label="WeatherAPI 密钥（备用）">
        <div class="weather-key">
          <input
            type="text"
            aria-label="WeatherAPI 密钥"
            value=""
            placeholder={s['weather_api_key'] || '粘贴密钥'}
            onchange={(e) => save('weather_api_key', e.currentTarget.value)}
          />
          <button type="button" class="weather-link" onclick={() => void openWeatherApi()}>
            weatherapi.com
          </button>
        </div>
      </Row>
      <Row label="启用 WeatherAPI 备用服务">
        <Toggle
          checked={s['weather_api_enabled'] !== 'false'}
          label="启用 WeatherAPI 备用服务"
          onchange={(v) => save('weather_api_enabled', String(v))}
        />
      </Row>
      <Row label="定位失败时使用 IP 城市">
        <Toggle
          checked={s['weather_ip_fallback'] !== 'false'}
          label="定位失败时使用 IP 城市"
          onchange={(v) => save('weather_ip_fallback', String(v))}
        />
      </Row>
    </Card>
  {/if}
</div>

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .weather-key {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  input,
  select {
    height: var(--ctl);
    max-width: 180px;
    padding: 0 6px;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--card);
    color: var(--fg);
    font: inherit;
    font-size: 12px;
  }
  .weather-key input {
    flex: 1;
    min-width: 0;
  }
  .weather-link {
    flex: 0 0 auto;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--ctl-fg);
    font: inherit;
    font-size: 11.5px;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: default;
  }
  .weather-link:hover {
    color: var(--fg);
  }
  .weather-link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  input:focus,
  select:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .error {
    margin: 0;
    padding: 7px 10px;
    border-radius: 8px;
    background: var(--error-soft, var(--pill));
    color: var(--error);
    font-size: 11.5px;
    user-select: text;
  }
</style>
