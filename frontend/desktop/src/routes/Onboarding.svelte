<script lang="ts">
  import { onMount } from 'svelte';
  import BrandMark from '../BrandMark.svelte';
  import Toast from '../lib/ui/Toast.svelte';
  import { startTheme } from '../lib/theme';
  import { t, toggleLanguage } from '../lib/i18n';
  import { Panel } from '../mygo';

  type Mode = 'local' | 'remote';

  let mode = $state<Mode>('local');
  let localUsername = $state('admin');
  let localPassword = $state('');
  let localConfirm = $state('');
  let remoteUrl = $state('');
  let remoteUsername = $state('');
  let remotePassword = $state('');
  let testing = $state(false);
  let submitting = $state(false);
  let error = $state('');
  let notice = $state('');
  let keyboardNavigation = $state(false);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function showNotice(msg: string) {
    notice = msg;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      if (notice === msg) notice = '';
    }, 2600);
  }

  onMount(() => {
    const stopTheme = startTheme('system');
    return () => {
      stopTheme();
      clearTimeout(noticeTimer);
    };
  });

  async function testConnection() {
    const url = remoteUrl.trim();
    if (!url) {
      error = $t('common.remoteUrlRequired');
      return;
    }
    if (testing || submitting) return;
    testing = true;
    error = '';
    notice = '';
    try {
      const res = await Panel.testBackendConnection(url, remoteUsername.trim(), remotePassword);
      if (res.ok) {
        showNotice(
          res.message ||
            (res.version
              ? $t('common.connectSuccessVer', { ver: `v${res.version}` })
              : $t('common.connectSuccess')),
        );
      } else {
        error = res.message || $t('common.connectFailed');
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      testing = false;
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || testing) return;

    if (mode === 'local') {
      if (localPassword.length < 8) {
        error = $t('common.passwordTooShort');
        return;
      }
      if (localPassword !== localConfirm) {
        error = $t('common.passwordMismatch');
        return;
      }
    } else {
      if (!remoteUrl.trim()) {
        error = $t('common.remoteUrlRequired');
        return;
      }
      if (!remotePassword) {
        error = $t('common.passwordRequired');
        return;
      }
    }

    submitting = true;
    error = '';
    notice = '';
    try {
      const res =
        mode === 'local'
          ? await Panel.completeOnboarding('local', '', localUsername.trim() || 'admin', localPassword)
          : await Panel.completeOnboarding(
              'remote',
              remoteUrl.trim(),
              remoteUsername.trim(),
              remotePassword,
            );
      if (!res.ok) {
        error =
          res.message ||
          (mode === 'remote' ? $t('common.connectFailedRetry') : $t('common.createFailedRetry'));
        submitting = false;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      submitting = false;
    }
  }
</script>

<svelte:window
  onblur={() => (keyboardNavigation = false)}
  onpointerdown={() => (keyboardNavigation = false)}
  onkeydown={(event) => {
    if (event.key === 'Tab') keyboardNavigation = true;
  }}
/>

<main class="shell" class:keyboard={keyboardNavigation}>
  <div class="titlebar-drag" aria-hidden="true"></div>
  <button
    type="button"
    class="lang-btn"
    aria-label={$t('lang.toggleAria')}
    onclick={() => void toggleLanguage()}
  >
    {$t('lang.toggleShort')}
  </button>

  <form class="content" onsubmit={submit}>
    <header class="hero">
      <BrandMark size={40} decorative />
      <h1>{$t('onboarding.welcome')}</h1>
      <p class="subtitle">{$t('onboarding.subtitle')}</p>
    </header>

    <div class="modes" role="radiogroup" aria-label={$t('onboarding.modeAria')}>
      <button
        type="button"
        role="radio"
        aria-checked={mode === 'local'}
        class="mode-card"
        class:active={mode === 'local'}
        onclick={() => {
          mode = 'local';
          error = '';
        }}
      >
        <svg class="mode-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </svg>
        <span class="mode-title">{$t('common.localMode')}</span>
        <span class="mode-desc">{$t('onboarding.localDesc')}</span>
      </button>

      <button
        type="button"
        role="radio"
        aria-checked={mode === 'remote'}
        class="mode-card"
        class:active={mode === 'remote'}
        onclick={() => {
          mode = 'remote';
          error = '';
        }}
      >
        <svg class="mode-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="6" rx="2" />
          <rect x="3" y="14" width="18" height="6" rx="2" />
          <path d="M7 7h.01M7 17h.01" />
        </svg>
        <span class="mode-title">{$t('common.remoteMode')}</span>
        <span class="mode-desc">{$t('onboarding.remoteDesc')}</span>
      </button>
    </div>

    {#if mode === 'local'}
      <div class="form-card">
        <label class="field">
          <span class="field-label">{$t('common.username')}</span>
          <input
            type="text"
            aria-label={$t('onboarding.localUserAria')}
            autocomplete="username"
            spellcheck="false"
            placeholder="admin"
            bind:value={localUsername}
          />
        </label>
        <label class="field">
          <span class="field-label">{$t('common.password')}</span>
          <input
            type="password"
            aria-label={$t('onboarding.localPwAria')}
            autocomplete="new-password"
            placeholder={$t('common.atLeast8Chars')}
            bind:value={localPassword}
          />
        </label>
        <label class="field">
          <span class="field-label">{$t('common.confirmPassword')}</span>
          <input
            type="password"
            aria-label={$t('onboarding.localConfirmAria')}
            autocomplete="new-password"
            placeholder={$t('common.reenterPassword')}
            bind:value={localConfirm}
          />
        </label>
      </div>
    {:else}
      <div class="form-card">
        <label class="field">
          <span class="field-label">{$t('common.backendUrl')}</span>
          <input
            type="url"
            aria-label={$t('onboarding.remoteUrlAria')}
            autocomplete="off"
            spellcheck="false"
            placeholder={$t('onboarding.remoteUrlPlaceholder')}
            bind:value={remoteUrl}
          />
        </label>
        <label class="field">
          <span class="field-label">{$t('common.username')}</span>
          <input
            type="text"
            aria-label={$t('onboarding.remoteUserAria')}
            autocomplete="username"
            spellcheck="false"
            placeholder={$t('onboarding.remoteUserPlaceholder')}
            bind:value={remoteUsername}
          />
        </label>
        <label class="field">
          <span class="field-label">{$t('common.password')}</span>
          <input
            type="password"
            aria-label={$t('onboarding.remotePwAria')}
            autocomplete="current-password"
            placeholder={$t('onboarding.remotePwPlaceholder')}
            bind:value={remotePassword}
          />
        </label>
      </div>
    {/if}

    <div class="spacer"></div>

    <footer class="actions">
      {#if mode === 'remote'}
        <button
          type="button"
          class="btn"
          disabled={testing || submitting}
          onclick={() => void testConnection()}
        >
          {testing ? $t('common.testing') : $t('common.testConnection')}
        </button>
        <button type="submit" class="btn primary" disabled={submitting || testing}>
          {submitting ? $t('onboarding.loggingIn') : $t('onboarding.loginEnter')}
        </button>
      {:else}
        <button type="submit" class="btn primary wide" disabled={submitting}>
          {submitting ? $t('onboarding.creating') : $t('onboarding.createEnter')}
        </button>
      {/if}
    </footer>
  </form>

  <Toast
    message={error || notice}
    tone={error ? 'error' : 'status'}
    onclose={() => {
      error = '';
    }}
  />
</main>

<style>
  .shell:not(.keyboard) :global(button:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .shell {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100dvh;
    width: 100%;
    background: var(--bg);
    color: var(--fg);
    overflow: hidden;
  }
  .titlebar-drag {
    flex: none;
    height: 34px;
    -webkit-app-region: drag;
  }
  .lang-btn {
    position: absolute;
    top: 10px;
    right: 14px;
    z-index: 2;
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    -webkit-app-region: no-drag;
    transition: color 150ms, border-color 150ms, background 150ms;
  }
  .lang-btn:hover {
    color: var(--fg);
    border-color: var(--line-strong);
    background: var(--pill);
  }
  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 15px;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 36px 24px;
  }
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
    -webkit-app-region: drag;
  }
  .hero h1 {
    margin: 2px 0 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: var(--fg);
  }
  .subtitle {
    margin: 0;
    font-size: 12.5px;
    color: var(--muted);
  }
  .modes {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    -webkit-app-region: no-drag;
  }
  .mode-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 5px;
    padding: 13px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--fg);
    text-align: left;
    cursor: pointer;
    transition:
      border-color var(--dur-color) var(--ease),
      background-color var(--dur-color) var(--ease),
      box-shadow var(--dur-color) var(--ease);
  }
  .mode-card:hover:not(.active) {
    border-color: var(--line-strong);
    background: var(--surface-2);
  }
  .mode-card.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: 0 0 0 1px var(--accent-line);
  }
  .mode-icon {
    width: 19px;
    height: 19px;
    fill: none;
    stroke: var(--fg-2);
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: stroke var(--dur-color) var(--ease);
  }
  .mode-card.active .mode-icon {
    stroke: var(--accent);
  }
  .mode-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--fg);
  }
  .mode-desc {
    font-size: 11.5px;
    line-height: 1.35;
    color: var(--muted);
  }
  .form-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    -webkit-app-region: no-drag;
  }
  .field {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    align-items: center;
    gap: 10px;
  }
  .field-label {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--fg-2);
  }
  .field input {
    width: 100%;
    height: 30px;
    padding: 0 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--surface-2);
    color: var(--fg);
    font-family: inherit;
    font-size: 12.5px;
    outline: none;
    -webkit-user-select: text;
    user-select: text;
    caret-color: var(--accent);
    transition:
      border-color var(--dur-fast) var(--ease),
      box-shadow var(--dur-fast) var(--ease);
  }
  .field input:focus {
    border-color: var(--accent);
  }
  .field input::placeholder {
    color: var(--faint);
  }
  .spacer {
    flex: 1;
    min-height: 0;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    -webkit-app-region: no-drag;
  }
  .btn {
    height: 34px;
    padding: 0 16px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-control);
    background: var(--surface);
    color: var(--fg);
    font-family: inherit;
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease),
      border-color var(--dur-fast) var(--ease),
      opacity var(--dur-fast) var(--ease);
  }
  .btn:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .btn.primary {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
  }
  .btn.primary:hover:not(:disabled) {
    filter: brightness(1.06);
  }
  .btn.wide {
    width: 100%;
  }
</style>
