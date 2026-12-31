<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Action } from './action.svelte';

  let { action, children }: { action: Action; children?: Snippet } = $props();
</script>

<!-- Two lines high on a display, so that the keys below don't move when a longer answer appears -->
<p class={['text-sm in-[.display]:min-h-10', action.failed && !action.busy && 'text-red-400']} role="status">
  {#if action.busy}
    <span class="animate-wait" aria-hidden="true">Please wait...</span>
  {:else}
    {action.message}
  {/if}
  {@render children?.()}
</p>
