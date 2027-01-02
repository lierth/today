<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../i18n';

  export interface SelectOption {
    value: string;
    label: string;
  }

  interface Props {
    value?: string;
    options: SelectOption[];
    ariaLabel: string;
    disabled?: boolean;
    placeholder?: string;
    minWidth?: string;
    maxWidth?: string;
    onchange?: (value: string) => void;
  }

  let {
    value = $bindable(''),
    options,
    ariaLabel,
    disabled = false,
    placeholder = '',
    minWidth = '112px',
    maxWidth = '260px',
    onchange,
  }: Props = $props();

  const SEARCH_THRESHOLD = 12;
  const listboxId = `csel-${Math.random().toString(36).slice(2, 9)}`;

  let open = $state(false);
  let closing = $state(false);
  let openUp = $state(false);
  let activeIndex = $state(-1);
  let query = $state('');
  let closeTimer: number | null = null;
  let trigger: HTMLButtonElement | undefined = $state();
  let menuEl: HTMLDivElement | undefined = $state();
  let listEl: HTMLDivElement | undefined = $state();
  let searchEl: HTMLInputElement | undefined = $state();
  let menuStyle = $state('');

  const searchable = $derived(options.length >= SEARCH_THRESHOLD);
  const filteredOptions = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!searchable || !q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    );
  });

  const selected = $derived(options.find((o) => o.value === value));
  const displayLabel = $derived(selected?.label ?? (options.length === 0 ? placeholder : value));

  function updatePosition() {
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = searchable ? Math.max(rect.width, 200) : rect.width;
    const gap = 6;
    const edgePad = 10;
    const spaceBelow = window.innerHeight - rect.bottom - edgePad;
    const spaceAbove = rect.top - edgePad;
    const searchH = searchable ? 37 : 0;
    const estimated = Math.min(filteredOptions.length * 31 + 12 + searchH, 268);
    const shouldOpenUp = spaceBelow < Math.min(estimated, 200) && spaceAbove > spaceBelow;
    openUp = shouldOpenUp;
    const maxHeight = Math.max(112, Math.min(268, shouldOpenUp ? spaceAbove : spaceBelow));
    const rightAlignedLeft = rect.right - width;
    const left = Math.min(
      Math.max(8, searchable && rightAlignedLeft >= 8 ? rightAlignedLeft : rect.left),
      Math.max(8, window.innerWidth - width - 8),
    );

    if (shouldOpenUp) {
      menuStyle = `left:${left}px;bottom:${window.innerHeight - rect.top + gap}px;width:${width}px;max-height:${maxHeight}px;`;
    } else {
      menuStyle = `left:${left}px;top:${rect.bottom + gap}px;width:${width}px;max-height:${maxHeight}px;`;
    }
  }

  function centerActiveOption(instant = true) {
    if (!listEl || activeIndex < 0) return;
    const el = listEl.querySelector<HTMLButtonElement>(`[data-idx="${activeIndex}"]`);
    if (!el) return;
    if (typeof listEl.clientHeight === 'number' && listEl.clientHeight > 0) {
      const targetTop = el.offsetTop - (listEl.clientHeight - el.offsetHeight) / 2;
      const maxScroll = Math.max(0, listEl.scrollHeight - listEl.clientHeight);
      const clamped = Math.min(maxScroll, Math.max(0, targetTop));
      if (instant) {
        listEl.scrollTop = clamped;
      } else {
        listEl.scrollTo?.({ top: clamped, behavior: 'smooth' });
      }
    } else {
      el.scrollIntoView?.({ block: 'center' });
    }
  }

  function keepActiveVisible() {
    if (!listEl || activeIndex < 0) return;
    const el = listEl.querySelector<HTMLButtonElement>(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }

  async function openMenu() {
    if (disabled || options.length === 0) return;
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    closing = false;
    query = '';
    open = true;
    const idx = options.findIndex((o) => o.value === value);
    activeIndex = idx >= 0 ? idx : 0;
    updatePosition();
    await tick();
    updatePosition();
    await tick();
    centerActiveOption(true);
    if (searchable) {
      searchEl?.focus({ preventScroll: true });
    }
  }

  function closeMenu(returnFocus = false) {
    if (!open) return;
    open = false;
    activeIndex = -1;
    query = '';
    if (returnFocus) trigger?.focus();
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      closing = false;
      return;
    }
    closing = true;
    if (closeTimer !== null) window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => {
      closing = false;
      closeTimer = null;
    }, 150);
  }

  function pick(opt: SelectOption) {
    const changed = opt.value !== value;
    value = opt.value;
    closeMenu(true);
    if (changed) onchange?.(opt.value);
  }

  function toggleMenu() {
    if (open) closeMenu(false);
    else void openMenu();
  }

  function onQueryInput() {
    const idx = filteredOptions.findIndex((o) => o.value === value);
    activeIndex = idx >= 0 ? idx : filteredOptions.length > 0 ? 0 : -1;
    if (listEl) listEl.scrollTop = 0;
  }

  function handleListNavKey(event: KeyboardEvent, fromSearch: boolean) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        void openMenu();
        return;
      }
      if (filteredOptions.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activeIndex = (activeIndex + step + filteredOptions.length) % filteredOptions.length;
      keepActiveVisible();
    } else if (event.key === 'Home' && open && !fromSearch) {
      event.preventDefault();
      activeIndex = filteredOptions.length > 0 ? 0 : -1;
      keepActiveVisible();
    } else if (event.key === 'End' && open && !fromSearch) {
      event.preventDefault();
      activeIndex = filteredOptions.length - 1;
      keepActiveVisible();
    } else if (event.key === 'Enter' || (!fromSearch && event.key === ' ')) {
      event.preventDefault();
      if (!open) {
        void openMenu();
      } else if (activeIndex >= 0 && filteredOptions[activeIndex]) {
        pick(filteredOptions[activeIndex]!);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === 'Tab' && open) {
      closeMenu(false);
    }
  }

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (!open) return;
    const target = event.target as Node | null;
    if (target && (trigger?.contains(target) || menuEl?.contains(target))) return;
    closeMenu(false);
  }

  function onWindowScroll(event: Event) {
    if (!open) return;
    const target = event.target as Node | null;
    if (target && menuEl?.contains(target)) return;
    updatePosition();
  }
</script>

<svelte:window
  onpointerdown={onWindowPointerDown}
  onresize={() => open && updatePosition()}
  onscroll={onWindowScroll}
/>

<div class="csel" style:min-width={minWidth} style:max-width={maxWidth}>
  <button
    bind:this={trigger}
    type="button"
    class="csel-trigger"
    class:open
    role="combobox"
    aria-label={ariaLabel}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? listboxId : undefined}
    data-value={value}
    {disabled}
    onclick={toggleMenu}
    onkeydown={(e) => handleListNavKey(e, false)}
  >
    <span class="csel-label" class:placeholder={!selected && options.length === 0}>
      {displayLabel}
    </span>
    <svg class="csel-chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 6.5 8 10l3.5-3.5" />
    </svg>
  </button>

  {#if open || closing}
    <div
      use:portal
      bind:this={menuEl}
      class="csel-menu"
      class:open-up={openUp}
      class:closing
      aria-hidden={closing || undefined}
      style={menuStyle}
    >
      {#if searchable}
        <div class="csel-search">
          <svg class="csel-search-icon" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" />
          </svg>
          <input
            bind:this={searchEl}
            type="text"
            class="csel-search-input"
            aria-label={$t('common.filterAria', { label: ariaLabel })}
            placeholder={$t('common.filter')}
            autocomplete="off"
            spellcheck="false"
            bind:value={query}
            oninput={onQueryInput}
            onkeydown={(e) => handleListNavKey(e, true)}
          />
          {#if query}
            <button
              type="button"
              class="csel-search-clear"
              aria-label={$t('common.clearFilter')}
              onclick={() => {
                query = '';
                onQueryInput();
                searchEl?.focus();
              }}
            >
              <svg viewBox="0 0 12 12" aria-hidden="true">
                <path d="M3 3 9 9M9 3 3 9" />
              </svg>
            </button>
          {/if}
        </div>
      {/if}

      <div
        bind:this={listEl}
        id={listboxId}
        class="csel-list"
        role={closing ? undefined : 'listbox'}
        aria-label={ariaLabel}
      >
        {#if filteredOptions.length === 0}
          <div class="csel-empty">{$t('common.noMatches')}</div>
        {:else}
          {#each filteredOptions as opt, i (opt.value)}
            {@const isSelected = opt.value === value}
            <button
              type="button"
              class="csel-option"
              class:selected={isSelected}
              class:active={i === activeIndex}
              role="option"
              aria-selected={isSelected}
              data-idx={i}
              data-value={opt.value}
              onpointerenter={() => (activeIndex = i)}
              onclick={() => pick(opt)}
            >
              <span class="csel-opt-text">{opt.label}</span>
              {#if isSelected}
                <svg class="csel-check" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                </svg>
              {/if}
            </button>
          {/each}
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .csel {
    position: relative;
    display: inline-flex;
    flex: 0 1 auto;
  }

  /* Trigger: clean 1px border + soft 3px halo on focus/open */
  .csel-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    height: 30px;
    padding: 0 9px 0 11px;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--pill);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    transition:
      border-color 0.14s var(--ease),
      background 0.14s var(--ease),
      box-shadow 0.14s var(--ease);
  }
  .csel-trigger:hover:not(:disabled) {
    background: var(--pill-hover);
    border-color: var(--line-strong);
  }
  .csel-trigger.open,
  .csel-trigger:focus-visible {
    outline: none;
    border-color: var(--accent);
  }
  .csel-trigger:focus {
    outline: none;
  }
  .csel-trigger:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .csel-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
  }
  .csel-label.placeholder {
    color: var(--muted);
  }
  .csel-chevron {
    width: 13px;
    height: 13px;
    flex: none;
    fill: none;
    stroke: var(--muted);
    stroke-width: 1.9;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition:
      transform 0.15s var(--ease),
      stroke 0.15s var(--ease);
  }
  .csel-trigger.open .csel-chevron {
    transform: rotate(180deg);
    stroke: var(--fg);
  }

  /* macOS frosted popover shell */
  .csel-menu {
    position: fixed;
    z-index: var(--z-context);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: var(--radius-floating);
    border: 1px solid var(--line);
    background: color-mix(in srgb, var(--popover-bg) 92%, transparent);
    backdrop-filter: var(--glass-popover);
    -webkit-backdrop-filter: var(--glass-popover);
    box-shadow: var(--shadow-popover);
    transform-origin: top center;
    animation: csel-in 220ms var(--ease-out) both;
  }
  .csel-menu.open-up {
    transform-origin: bottom center;
    animation-name: csel-in-up;
  }
  .csel-menu.closing {
    pointer-events: none;
    animation: csel-out 150ms var(--ease-in) both;
  }
  .csel-menu.open-up.closing {
    animation-name: csel-out-up;
  }

  @keyframes csel-in {
    from {
      opacity: 0;
      transform: translateY(-4px) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  @keyframes csel-in-up {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  @keyframes csel-out {
    from {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    to {
      opacity: 0;
      transform: translateY(-4px) scale(0.96);
    }
  }
  @keyframes csel-out-up {
    from {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    to {
      opacity: 0;
      transform: translateY(4px) scale(0.96);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .csel-menu {
      animation: none;
    }
    .csel-chevron,
    .csel-trigger,
    .csel-option {
      transition: none;
    }
  }

  /* Pinned lightweight filter input for long lists (>= 12 options) */
  .csel-search {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    padding: 6px 8px 6px 10px;
    border-bottom: 1px solid var(--line-2);
  }
  .csel-search-icon {
    width: 13px;
    height: 13px;
    flex: none;
    fill: none;
    stroke: var(--muted);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .csel-search-input {
    flex: 1;
    min-width: 0;
    height: 24px !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    background: transparent !important;
    box-shadow: none !important;
    color: var(--fg);
    font: inherit;
    font-size: 12.5px !important;
    outline: none !important;
    -webkit-user-select: text;
    user-select: text;
    caret-color: var(--accent);
  }
  .csel-search-input::placeholder {
    color: var(--faint);
  }
  .csel-search-clear {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--muted);
    cursor: pointer;
  }
  .csel-search-clear:hover {
    color: var(--fg);
    background: var(--pill-hover);
  }
  .csel-search-clear svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
  }

  /* Separate scrollable option list with even 5px inset */
  .csel-list {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 5px;
    overflow-y: auto;
    scrollbar-width: none;
    -ms-overflow-style: none;
  }
  .csel-list::-webkit-scrollbar {
    display: none;
    width: 0;
    height: 0;
  }
  .csel-empty {
    padding: 14px 10px;
    text-align: center;
    font-size: 12px;
    color: var(--muted);
  }

  .csel-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex: none;
    width: 100%;
    min-height: 30px;
    padding: 6px 10px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
    font-weight: 400;
    line-height: 1.25;
    text-align: left;
    cursor: pointer;
    transition:
      background 0.1s var(--ease),
      color 0.1s var(--ease);
  }
  .csel-option.active {
    background: var(--pill);
  }
  .csel-option.selected {
    font-weight: 600;
    color: var(--accent);
    background: var(--accent-soft);
  }
  .csel-option.selected.active {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
  }
  .csel-opt-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .csel-check {
    width: 13px;
    height: 13px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
