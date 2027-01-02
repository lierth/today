<script lang="ts">
  /**
   * The settings window: a modern macOS dual-pane workspace with a fixed 192px
   * sidebar (respecting traffic-light safe area) and a scrollbar-free content
   * canvas. The tab lives in the URL (?tab=devices).
   */
  import { isMyGo } from 'mygo-runtime';
  import { onMount, tick } from 'svelte';
  import { Panel, type SettingsView } from '../mygo';
  import BrandMark from '../BrandMark.svelte';
  import Dot from '../lib/ui/Dot.svelte';
  import Toast from '../lib/ui/Toast.svelte';
  import { syncLanguageFromSettings, t } from '../lib/i18n';
  import { loadPrefs, startTheme, watchAccessibility } from '../lib/theme';
  import General from './settings/General.svelte';
  import Devices from './settings/Devices.svelte';
  import Network from './settings/Network.svelte';
  import About from './settings/About.svelte';

  type Tab = { id: string; label: string; icon: string };
  const tabs = $derived<Tab[]>([
    {
      id: 'general',
      icon: 'M4 7h16M4 17h16M8 4v6M16 14v6',
      label: $t('settings.tabGeneral'),
    },
    {
      id: 'devices',
      icon: 'M5 3h14v14H5zM9 21h6M12 17v4',
      label: $t('settings.tabDevices'),
    },
    {
      id: 'network',
      icon: 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M9 16a5 5 0 0 1 6 0M12 20h.01',
      label: $t('settings.tabNetwork'),
    },
    {
      id: 'about',
      icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v6M12 7h.01',
      label: $t('settings.tabAbout'),
    },
  ]);

  const tabIds = ['general', 'devices', 'network', 'about'];
  const wanted = new URLSearchParams(window.location.search).get('tab') ?? 'general';
  let tab = $state(tabIds.includes(wanted) ? wanted : 'general');
  let data = $state<SettingsView | null>(null);
  let error = $state('');
  let note = $state('');
  let saving = $state(0);
  let keyboardNavigation = $state(false);
  let noticeTimer: ReturnType<typeof setTimeout>;
  let focusRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  let body: HTMLDivElement;
  const live = isMyGo();

  const isRemote = $derived(data?.backend_mode === 'remote');
  const visibleTabs = $derived(tabs);
  const currentTab = $derived(visibleTabs.find((t) => t.id === tab) ?? visibleTabs[0]!);
  const currentTabIdx = $derived(
    Math.max(
      0,
      visibleTabs.findIndex((t) => t.id === tab),
    ),
  );
  let navEl = $state<HTMLDivElement | null>(null);
  let pillTop = $state(0);
  let pillHeight = $state(32);

  $effect(() => {
    void currentTabIdx;
    void visibleTabs.length;
    if (!navEl) return;
    const btn = navEl.querySelector<HTMLButtonElement>(`#tab-${tab}`);
    if (btn) {
      pillTop = btn.offsetTop || currentTabIdx * 34;
      pillHeight = btn.offsetHeight || 32;
    } else {
      pillTop = currentTabIdx * 34;
      pillHeight = 32;
    }
  });

  $effect(() => {
    void isRemote;
    if (!tabIds.includes(tab)) {
      chooseTab('general');
    }
  });

  function openWebSettings() {
    if (!live) return;
    Panel.openWebPath('/settings').catch((err) => {
      error = err instanceof Error ? err.message : String(err);
    });
  }

  async function load() {
    if (!live) return;
    try {
      data = await Panel.settingsData();
      syncLanguageFromSettings(data?.settings?.['language']);
      error = '';
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  /** save writes one key and reloads, so a hook's effect (login item, proxy)
      shows up in the card that owns it. */
  async function save(key: string, value: string) {
    if (!live) return;
    saving++;
    clearTimeout(noticeTimer);
    try {
      await Panel.setSetting(key, value);
      note = $t('common.saved');
      await load();
      noticeTimer = setTimeout(() => (note = ''), 2000);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      saving--;
    }
  }

  function chooseTab(id: string) {
    tab = id;
    if (body) body.scrollTop = 0;
    history.replaceState(null, '', `?tab=${id}`);
  }

  /** Arrow keys move between tabs and give the new one focus; the roving
      tabindex keeps only the current tab reachable by Tab itself. */
  function onTabKey(event: KeyboardEvent) {
    const keys: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -1,
      ArrowDown: 1,
    };
    const step = keys[event.key];
    let next: number;
    if (step)
      next = (visibleTabs.findIndex((t) => t.id === tab) + step + visibleTabs.length) % visibleTabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = visibleTabs.length - 1;
    else return;
    event.preventDefault();
    keyboardNavigation = true;
    const picked = visibleTabs[next];
    if (!picked) return;
    chooseTab(picked.id);
    const list = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(
      '[role="tab"]',
    );
    list[next]?.focus();
  }

  function scheduleFocusRefresh() {
    if (!live || saving !== 0) return;
    clearTimeout(focusRefreshTimer);
    focusRefreshTimer = setTimeout(() => {
      focusRefreshTimer = undefined;
      if (live && saving === 0) {
        void loadPrefs();
        void load();
      }
    }, 120);
  }

  function onWindowFocus() {
    keyboardNavigation = false;
    scheduleFocusRefresh();
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      scheduleFocusRefresh();
    }
  }

  onMount(() => {
    const stopAccessibility = watchAccessibility();
    const stopTheme = startTheme('system');
    document.addEventListener('visibilitychange', onVisibilityChange);
    let active = true;
    void (async () => {
      await loadPrefs();
      await load();
      await tick();
      if (active && live) await Panel.settingsReady();
    })().catch((err) => {
      if (active) error = err instanceof Error ? err.message : String(err);
    });
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopAccessibility?.();
      stopTheme();
      clearTimeout(noticeTimer);
      clearTimeout(focusRefreshTimer);
    };
  });
</script>

<svelte:window
  onfocus={onWindowFocus}
  onblur={() => (keyboardNavigation = false)}
  onpointerdown={() => (keyboardNavigation = false)}
  onkeydown={(event) => {
    if (event.key === 'Tab') keyboardNavigation = true;
  }}
/>

<div class="window" class:keyboard={keyboardNavigation}>
  <aside class="sidebar">
    <div class="sidebar-top">
      <div class="brand">
        <BrandMark size={20} decorative />
        <span class="brand-title">{$t('settings.title')}</span>
      </div>
    </div>

    <div
      class="tabs"
      role="tablist"
      aria-label={$t('settings.groupAria')}
      aria-orientation="vertical"
      tabindex="-1"
      onkeydown={onTabKey}
    >
      <div class="sidebar-nav" bind:this={navEl}>
        <span
          class="nav-pill"
          aria-hidden="true"
          style:transform={`translate3d(0, ${pillTop}px, 0)`}
          style:height={`${pillHeight}px`}
        ></span>
        {#each visibleTabs as t (t.id)}
          <button
            type="button"
            id={`tab-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="settings-content"
            tabindex={tab === t.id ? 0 : -1}
            class:on={tab === t.id}
            onclick={() => chooseTab(t.id)}
          >
            <svg class="nav-mark" viewBox="0 0 24 24" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            <span>{t.label}</span>
          </button>
        {/each}
      </div>
    </div>

    <div class="sidebar-foot">
      {#if data}
        <div class="mode-pill">
          <Dot tone={isRemote ? 'warn' : 'ok'} label={isRemote ? $t('common.remoteModeShort') : $t('common.localModeShort')} />
          <span>{isRemote ? $t('common.remoteMode') : $t('common.localMode')}</span>
        </div>
        {#if data.version}
          <span class="ver">v{data.version}</span>
        {/if}
      {/if}
    </div>
  </aside>

  <section class="pane">
    <header class="pane-head">
      <h1 class="pane-title">{currentTab.label}</h1>
      <div class="head-actions">
        <span class="note" aria-live="polite">{saving ? $t('common.saving') : note}</span>
        {#if isRemote}
          <button type="button" class="btn plain web-link" onclick={openWebSettings}>
            {$t('settings.fullWebSettings')}
          </button>
        {/if}
      </div>
    </header>

    <Toast
      message={error}
      tone="error"
      onclose={() => {
        error = '';
      }}
    />

    <div
      class="body"
      bind:this={body}
      role="tabpanel"
      id="settings-content"
      aria-labelledby={`tab-${tab}`}
    >
      {#if !data}
        {#if error}
          <div class="loading">
            <p>{$t('settings.loadFailed')}</p>
            <button class="btn" type="button" onclick={load}>{$t('settings.reload')}</button>
          </div>
        {:else}
          <div class="sk-settings" role="status" aria-label={$t('settings.loading')}>
            {#each [0, 1] as cardIdx (cardIdx)}
              <div class="sk-card">
                <div class="sk-card-head">
                  <span class="ui-skeleton sk-head-bar"></span>
                </div>
                {#each cardIdx === 0 ? [0, 1, 2, 3] : [0, 1, 2] as rowIdx (rowIdx)}
                  <div class="sk-setting-row">
                    <div class="sk-setting-copy">
                      <span class="ui-skeleton sk-label" class:wide={rowIdx % 2 === 1}></span>
                      <span class="ui-skeleton sk-hint"></span>
                    </div>
                    <span
                      class="ui-skeleton"
                      class:sk-toggle={rowIdx % 2 === 0}
                      class:sk-ctrl={rowIdx % 2 === 1}
                    ></span>
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      {:else}
        {#key tab}
          <div class="tab-stage">
            <fieldset disabled={saving > 0} aria-busy={saving > 0}>
              {#if tab === 'general'}<General {data} {save} />
              {:else if tab === 'devices'}<Devices {data} reload={load} />
              {:else if tab === 'network'}<Network {data} {save} reload={load} />
              {:else}<About {data} {save} reload={load} />{/if}
            </fieldset>
          </div>
        {/key}
      {/if}
    </div>
  </section>
</div>

<style>
  .window:not(.keyboard) :global(button:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .window {
    display: grid;
    grid-template-columns: 192px minmax(0, 1fr);
    height: 100dvh;
    overflow: hidden;
  }

  /* Left macOS Sidebar */
  .sidebar {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    padding: 0 10px 12px;
    background: var(--sidebar);
    border-right: 1px solid var(--line);
    user-select: none;
  }

  .sidebar-top {
    --app-region: drag;
    padding: max(42px, var(--mygo-titlebar-height, 28px)) 8px 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .brand-title {
    font-size: 13px;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--fg);
  }

  .tabs {
    --app-region: no-drag;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .sidebar-nav {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .nav-pill {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 32px;
    border-radius: var(--radius-control);
    background: var(--thumb);
    box-shadow: var(--shadow-thumb);
    pointer-events: none;
    transition: transform 300ms var(--ease-out, ease);
  }
  .tabs button {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    height: 32px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--fg-2);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition:
      color var(--dur-fast, 130ms) var(--ease-out, ease),
      background var(--dur-fast, 130ms) var(--ease-out, ease);
  }
  .tabs button:hover:not(.on) {
    background: color-mix(in srgb, var(--surface) 55%, transparent);
    color: var(--fg);
  }
  .tabs button.on {
    color: var(--fg);
    font-weight: 600;
  }
  .tabs button.on .nav-mark {
    color: var(--accent);
    transform: scale(1.06);
  }

  .nav-mark {
    width: 15px;
    height: 15px;
    flex: none;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.85;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition:
      color var(--dur-fast, 130ms) var(--ease-out, ease),
      transform var(--dur-fast, 130ms) var(--ease-out, ease);
  }
  .tab-stage {
    animation: tab-enter 300ms var(--ease-out, ease) backwards;
  }
  @keyframes tab-enter {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .nav-pill,
    .nav-mark,
    .tab-stage {
      transition: none;
      animation: none;
    }
  }

  .sidebar-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 10px 6px 2px;
    border-top: 1px solid var(--line-2);
  }
  .mode-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--line);
    font-size: 10.5px;
    font-weight: 600;
    color: var(--fg-2);
    white-space: nowrap;
  }
  .ver {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  /* Right content pane */
  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    overflow: hidden;
  }
  .pane-head {
    --app-region: drag;
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 48px;
    padding: 10px 24px 6px;
    user-select: none;
  }
  .pane-title {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--fg);
  }
  .note {
    font-size: var(--size-meta);
    color: var(--muted);
    white-space: nowrap;
    transition: opacity 220ms var(--ease-out);
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    -webkit-app-region: no-drag;
  }
  .web-link {
    font-size: 12px;
    height: 26px;
    padding: 0 9px;
    white-space: nowrap;
  }
  .note:not(:empty) {
    animation: note-enter 220ms var(--ease-out) both;
  }
  @keyframes note-enter {
    from {
      opacity: 0;
      transform: translateY(-3px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 24px 24px;
  }
  fieldset {
    width: 100%;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .loading {
    padding: 36px 0;
    color: var(--muted);
    font-size: var(--size-control);
    text-align: center;
  }
  .sk-settings {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
  }
  .sk-card {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-surface);
    background: var(--card);
  }
  .sk-card-head {
    padding: 10px 14px;
    border-bottom: 1px solid var(--line-2);
    background: var(--card-2);
  }
  .sk-head-bar {
    display: block;
    width: 78px;
    height: 11px;
    border-radius: 4px;
  }
  .sk-setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 48px;
    padding: 10px 14px;
    border-top: 1px solid var(--line-2);
  }
  .sk-setting-row:first-of-type {
    border-top: 0;
  }
  .sk-setting-copy {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1;
    min-width: 0;
  }
  .sk-label {
    width: 96px;
    height: 12px;
    border-radius: 4px;
  }
  .sk-label.wide {
    width: 132px;
  }
  .sk-hint {
    width: 48%;
    max-width: 220px;
    height: 9px;
    border-radius: 999px;
  }
  .sk-toggle {
    width: 34px;
    height: 20px;
    border-radius: 999px;
    flex: none;
  }
  .sk-ctrl {
    width: 112px;
    height: 28px;
    border-radius: var(--radius-control);
    flex: none;
  }
</style>
