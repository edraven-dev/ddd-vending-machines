<script lang="ts">
  import { page } from '$app/state';
  import '../app.css';

  let { children } = $props();
</script>

<div class="mx-auto max-w-6xl p-3 text-zinc-200 sm:px-8 sm:py-5">
  {#if page.url.pathname !== '/'}
    <nav class="mb-1">
      <a class="inline-flex min-h-11 items-center gap-2 text-zinc-400 hover:text-white" href="/">
        <span aria-hidden="true">←</span>
        Head office
      </a>
    </nav>
  {/if}
  <main>
    <!-- From one ATM to the next SvelteKit keeps the page, but its message, note and amount belong to one machine -->
    {#key page.url.pathname}
      {@render children()}
    {/key}
  </main>
</div>
