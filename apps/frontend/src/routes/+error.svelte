<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import type { ErrorProps } from './$types';

  let { error }: ErrorProps = $props();

  // The page comes back by itself once the server does
  $effect(() => {
    const timer = error.status >= 500 ? setTimeout(invalidateAll, 5_000) : undefined;
    return () => clearTimeout(timer);
  });
</script>

<svelte:head>
  <title>Out of order</title>
</svelte:head>

<div class="machine mx-auto grid max-w-md gap-4 [--glow:var(--color-red-400)]">
  <h1 class="sign text-2xl">Out of order</h1>
  <p class="display">{error.message}</p>
</div>
