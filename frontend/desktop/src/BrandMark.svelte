<script lang="ts">
  import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from '@today/shared/brand';

  interface Props {
    size?: number;
    decorative?: boolean;
  }
  let { size = 24, decorative = false }: Props = $props();
</script>

<span
  class="brand-mark"
  style:width={`${size}px`}
  style:height={`${size}px`}
  role={decorative ? undefined : 'img'}
  aria-label={decorative ? undefined : 'Today'}
  aria-hidden={decorative ? 'true' : undefined}
>
  <svg viewBox={BRAND_MARK_VIEWBOX} fill="none" aria-hidden="true">
    <path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d={BRAND_MARK_PATH} />
  </svg>
</span>

<style>
  .brand-mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    color: var(--fg);
  }
  .brand-mark svg {
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
