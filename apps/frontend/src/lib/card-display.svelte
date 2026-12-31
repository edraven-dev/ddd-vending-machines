<script lang="ts">
  import type { Action } from './action.svelte';
  import type { Money } from './api';
  import Message from './message.svelte';
  import type { Resource } from './resource.svelte';

  let { machine, action }: { machine: Resource<{ moneyInside: Money } | undefined>; action: Action } = $props();
</script>

<div class="display">
  {#if machine.error}
    <p class="mb-2 text-2xl">Out of order</p>
  {:else if machine.current}
    <dl>
      <div>
        <dt class="text-sm">Money inside</dt>
        <dd class="text-2xl">{machine.current.moneyInside.amount}</dd>
      </div>
    </dl>
  {:else}
    <p class="mb-2 animate-wait text-2xl">Please wait...</p>
  {/if}
  <Message {action} />
</div>
