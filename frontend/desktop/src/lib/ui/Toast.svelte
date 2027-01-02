<script lang="ts">
  import { t } from '../i18n';

  interface Props {
    message?: string;
    tone?: 'status' | 'error';
    bottom?: string;
    onclose?: () => void;
  }
  let { message = '', tone = 'status', bottom = '16px', onclose }: Props = $props();
</script>

{#if message}
  <div class="toast-host" style:bottom>
    <div
      class="toast-pill"
      class:is-error={tone === 'error'}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      >{#if tone === 'error'}<svg class="toast-icon is-error" viewBox="0 0 16 16" aria-hidden="true"
          ><path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" /></svg
        >{:else}<svg class="toast-icon" viewBox="0 0 16 16" aria-hidden="true"
          ><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg
        >{/if}<span class="toast-text">{message}</span>{#if tone === 'error' && onclose}<button
          type="button"
          class="toast-close"
          aria-label={$t('common.closeNotice')}
          onclick={() => onclose()}
          ><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3 9 9M9 3 3 9" /></svg
        ></button
      >{/if}</div>
  </div>
{/if}

<style>
  .toast-host {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    z-index: var(--z-toast);
    width: max-content;
    max-width: calc(100vw - 32px);
    pointer-events: none;
  }
  .toast-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 7px 12px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: color-mix(in srgb, var(--surface) 88%, transparent);
    backdrop-filter: var(--glass-popover);
    -webkit-backdrop-filter: var(--glass-popover);
    box-shadow: var(--shadow-popover);
    color: var(--fg);
    font-size: var(--size-meta);
    font-weight: 500;
    line-height: 1.35;
    animation: toast-in 200ms var(--ease-out, ease) both;
  }
  .toast-pill.is-error {
    pointer-events: auto;
    border-radius: 12px;
    border-color: color-mix(in srgb, var(--error) 35%, var(--line));
    background: color-mix(in srgb, var(--surface) 92%, var(--error-soft));
    color: var(--error);
  }
  .toast-icon {
    width: 13px;
    height: 13px;
    flex: none;
    fill: none;
    stroke: var(--success);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .toast-icon.is-error {
    stroke: var(--error);
  }
  .toast-text {
    overflow-wrap: anywhere;
  }
  .toast-close {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 18px;
    height: 18px;
    margin-left: 2px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    opacity: 0.72;
    cursor: pointer;
    transition:
      opacity var(--dur-fast, 140ms) var(--ease-out, ease),
      background-color var(--dur-fast, 140ms) var(--ease-out, ease);
  }
  .toast-close svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
  }
  .toast-close:hover {
    opacity: 1;
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.98);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast-pill {
      animation: none;
    }
  }
</style>
