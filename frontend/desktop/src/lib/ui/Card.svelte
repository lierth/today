<script lang="ts">
  import type { Snippet } from 'svelte';
  /** Flat archival sheet card: crisp 1px rule, zero shadow soup. */
  interface Props {
    title?: string;
    children?: Snippet;
  }
  let { title = '', children }: Props = $props();
</script>

<section class="card">
  {#if title}<h2>{title}</h2>{/if}
  {@render children?.()}
</section>

<style>
  .card {
    flex-shrink: 0;
    background: var(--surface);
    border-radius: var(--radius-surface);
    overflow: hidden;
    box-shadow: inset 0 0 0 1px var(--line);
  }
  :global(:root[data-window='settings']) .card {
    box-shadow: none;
    border: 1px solid var(--line);
  }
  h2 {
    margin: 0;
    padding: 10px 14px 6px;
    font-size: var(--size-label);
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.04em;
    user-select: none;
  }
</style>
