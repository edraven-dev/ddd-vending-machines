<script lang="ts">
  import type { Action } from './action.svelte';
  import type { HeadOffice, Money } from './api';
  import Message from './message.svelte';
  import type { Resource } from './resource.svelte';

  interface Props {
    headOffice: Resource<HeadOffice>;
    machine: Resource<{ moneyInside: Money } | undefined>;
    action: Action;
  }

  let { headOffice, machine, action }: Props = $props();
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
    <p class="mb-2 text-2xl"><span class="animate-wait">Please wait...</span></p>
  {/if}
  <Message {action}>
    {#if headOffice.current.cashOnItsWay.includes(machine.id)}
      <span class="block animate-wait text-(--glow)">The cash is on its way</span>
    {/if}
  </Message>
</div>
