<script lang="ts">
  /**
   * The quick-add field: the draft, the chips the parser found under it, and
   * the × that removes a chip by cutting its exact text out of the draft.
   */
  import { Panel, type Tag } from '../../mygo';
  import { tick } from 'svelte';
  import { cutFragment } from '../panel';
  import { t } from '../i18n';
  import { isMyGo } from 'mygo-runtime';

  interface Props {
    onsubmit?: (text: string) => void | Promise<void>;
    placeholder?: string;
    busy?: boolean;
  }
  let { onsubmit, placeholder = '', busy = false }: Props = $props();

  let draft = $state('');
  let tags = $state<Tag[]>([]);
  let composing = $state(false);
  let field: HTMLInputElement;
  // Two Enter presses in one frame both read `busy === false`, because the
  // prop has not been re-rendered yet; that is how one line became two rows.
  // A plain variable is decided the moment it is set.
  let submitting = false;
  // The draft a result belongs to: a slow parse of an earlier prefix must not label the new draft.
  let wanted = '';

  async function refresh(text: string) {
    wanted = text;
    if (!isMyGo() || text.trim() === '') {
      tags = [];
      return;
    }
    try {
      const found = await Panel.tags(text);
      if (wanted === text) tags = found;
    } catch {
      if (wanted === text) tags = [];
    }
  }

  function removeTag(tag: Tag) {
    draft = cutFragment(draft, tag.text);
    void refresh(draft);
  }

  async function submit() {
    const text = draft.trim();
    if (!text || busy || submitting) return;
    submitting = true;
    try {
      await onsubmit?.(text);
    } catch {
      // The caller shows the error. Keeping the draft is the point: a failed
      // write used to wipe the line the person had just typed.
      return;
    } finally {
      submitting = false;
    }
    draft = '';
    tags = [];
    wanted = '';
    await tick();
    field?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    // keyCode 229 is what Safari and some IMEs report instead of setting
    // isComposing; without it Enter chose a candidate and submitted at once.
    if (event.key === 'Enter' && !event.isComposing && !composing && event.keyCode !== 229) {
      event.preventDefault();
      void submit();
    }
  }
</script>

<div class="quick">
  <div class="entry">
    <input
      bind:this={field}
      type="text"
      bind:value={draft}
      placeholder={placeholder || $t('quickAdd.defaultPlaceholder')}
      aria-label={$t('quickAdd.aria')}
      autocomplete="off"
      spellcheck="false"
      oninput={() => void refresh(draft)}
      {onkeydown}
      oncompositionstart={() => (composing = true)}
      oncompositionend={() => {
        composing = false;
        void refresh(draft);
      }}
      disabled={busy}
    />
    <button
      type="button"
      class="submit"
      aria-label={$t('quickAdd.addTask')}
      disabled={busy || !draft.trim()}
      onclick={() => void submit()}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
    </button>
  </div>
  {#if tags.length > 0}
    <div class="tags" aria-label={$t('quickAdd.parsedTags')}>
      {#each tags as tag (tag.kind + tag.text)}
        <span class="chip {tag.kind}">
          {tag.label}
          <button type="button" aria-label={$t('quickAdd.removeTag', { label: tag.label })} onclick={() => removeTag(tag)}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2 8 8M8 2 2 8" /></svg>
          </button>
        </span>
      {/each}
    </div>
  {/if}
</div>

<style>
  .quick {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 6px;
    /* The field sits in the same content column as the rows above it, so its
       left edge lands on the checkbox column instead of the card's border. */
    padding: 0;
  }
  .entry {
    position: relative;
  }
  input {
    width: 100%;
    height: 36px;
    padding: 0 38px 0 11px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
    -webkit-user-select: text;
    user-select: text;
    caret-color: var(--accent);
    transition:
      border-color 220ms var(--ease-out),
      background 220ms var(--ease-out),
      box-shadow 220ms var(--ease-out);
  }
  input::placeholder {
    color: var(--faint);
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .submit {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 7px;
    background: var(--accent);
    color: var(--accent-fg);
    cursor: pointer;
    transform: scale(1);
    transition:
      background 220ms var(--ease-out),
      color 220ms var(--ease-out),
      transform 220ms var(--ease-out),
      opacity 220ms var(--ease-out);
  }
  .submit:hover:not(:disabled) {
    filter: brightness(1.06);
  }
  .submit:active:not(:disabled) {
    transform: scale(0.92);
  }
  .submit:disabled {
    background: transparent;
    color: var(--faint);
    opacity: 0.65;
    transform: scale(0.96);
  }
  .submit svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    /* The chips line up with the input's own text, which starts one border and
       ten padding past the field's edge. */
    padding-left: 11px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 22px;
    padding: 0 3px 0 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11.5px;
    font-weight: 500;
  }
  .chip.repeat {
    background: var(--pill);
    color: var(--fg-2);
  }
  .chip button {
    display: grid;
    place-items: center;
    width: 15px;
    height: 15px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    cursor: default;
    opacity: 0.7;
  }
  .chip button:hover {
    opacity: 1;
    background: var(--pill-hover);
  }
  .chip svg {
    width: 8px;
    height: 8px;
    stroke: currentcolor;
    stroke-width: 1.6;
    stroke-linecap: round;
    fill: none;
  }
</style>
