<script lang="ts">
  /** Spring-eased 34×20 switch matching the Web Toggle grammar. */
  interface Props {
    checked: boolean;
    label: string;
    disabled?: boolean;
    onchange?: (checked: boolean, event: MouseEvent) => void;
  }
  let { checked, label, disabled = false, onchange }: Props = $props();
</script>

<button
  type="button"
  class="toggle"
  class:on={checked}
  role="switch"
  aria-checked={checked}
  aria-label={label}
  {disabled}
  onclick={(e) => onchange?.(!checked, e)}
>
  <span class="knob"></span>
</button>

<style>
  .toggle {
    width: 34px;
    height: 20px;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: var(--faint);
    position: relative;
    cursor: pointer;
    transition:
      background 260ms var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1)),
      box-shadow 180ms var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1));
  }
  .toggle:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 24%, transparent);
  }
  .toggle.on {
    background: var(--fg);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 999px;
    background: var(--toggle-knob);
    box-shadow: var(--shadow-knob);
    transition:
      transform 260ms var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1)),
      width 180ms var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1)),
      background 220ms var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1));
  }
  .toggle.on .knob {
    background: var(--toggle-knob-on);
    transform: translateX(14px);
  }
  .toggle:active:not(:disabled) .knob {
    width: 19px;
  }
  .toggle.on:active:not(:disabled) .knob {
    transform: translateX(11px);
  }
  .toggle:disabled {
    opacity: 0.45;
    cursor: default;
  }
</style>
