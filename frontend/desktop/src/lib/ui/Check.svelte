<script lang="ts">
  import { t } from '../i18n';

  /** Rounded square tick box matching the web Ticket Row grammar. */
  interface Props {
    checked: boolean;
    failed?: boolean;
    priority?: number;
    label?: string;
    disabled?: boolean;
    onchange?: (checked: boolean) => void;
  }
  let {
    checked,
    failed = false,
    priority = 0,
    label = '',
    disabled = false,
    onchange,
  }: Props = $props();
</script>

<button
  type="button"
  class="check"
  class:checked
  class:failed
  data-priority={priority}
  role="checkbox"
  aria-checked={checked}
  aria-label={label || (checked ? $t('check.markUndone') : $t('check.markDone'))}
  {disabled}
  onclick={() => onchange?.(!checked)}
>
  {#if checked}
    <svg class="mark-ok" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.4 8.2 6.4 11.2 12.6 4.6" />
    </svg>
  {:else if failed}
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.4 4.4 11.6 11.6M11.6 4.4 4.4 11.6" />
    </svg>
  {/if}
</button>

<style>
  .check {
    position: relative;
    width: 18px;
    height: 18px;
    flex: none;
    margin: 0;
    padding: 0;
    border-radius: 5px;
    border: 1.5px solid var(--line-strong);
    background: transparent;
    display: grid;
    place-items: center;
    cursor: pointer;
    transition:
      background var(--dur-fast, 130ms) var(--ease-out, ease),
      border-color var(--dur-fast, 130ms) var(--ease-out, ease),
      transform var(--dur-fast, 130ms) var(--ease-out, ease);
  }
  .check::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
  .check:not(.checked):not(.failed)[data-priority='3'] {
    border-color: var(--q1);
  }
  .check:not(.checked):not(.failed)[data-priority='2'] {
    border-color: var(--q2);
  }
  .check:not(.checked):not(.failed)[data-priority='1'] {
    border-color: var(--q3);
  }
  .check:hover:not(:disabled) {
    border-color: var(--ink);
    background: var(--surface-2);
  }
  .check:active:not(:disabled) {
    transform: scale(0.9);
  }
  .check:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .check.checked {
    background: var(--accent);
    border-color: var(--accent);
    animation: check-pop 280ms var(--ease-out, ease);
  }
  .check.failed {
    background: var(--error);
    border-color: var(--error);
  }
  svg {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: var(--accent-fg);
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .mark-ok path {
    stroke-dasharray: 20;
    stroke-dashoffset: 0;
    animation: check-draw 280ms var(--ease-out, ease) both;
  }
  @keyframes check-pop {
    0% {
      transform: scale(0.84);
    }
    55% {
      transform: scale(1.1);
    }
    100% {
      transform: scale(1);
    }
  }
  @keyframes check-draw {
    from {
      stroke-dashoffset: 20;
    }
    to {
      stroke-dashoffset: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .check.checked,
    .mark-ok path {
      animation: none;
    }
  }
</style>
