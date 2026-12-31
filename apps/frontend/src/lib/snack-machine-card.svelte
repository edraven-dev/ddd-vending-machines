<script lang="ts">
  import { Action } from './action.svelte';
  import * as api from './api';
  import { cashOnItsWay } from './cash-on-its-way';
  import { machineSign } from './machine-sign';
  import Message from './message.svelte';
  import type { Resource } from './resource.svelte';
  import SnackPicture from './snack-picture.svelte';

  interface Props {
    headOffice: Resource<api.HeadOffice>;
    snackMachine: Resource<api.SnackMachine | undefined>;
  }

  let { headOffice, snackMachine }: Props = $props();

  const action = new Action(() => [headOffice, snackMachine]);
  const sign = $derived(machineSign('Snack machine', snackMachine.id));

  const unloadCash = async (fetch: api.Fetch) => {
    const onItsWay = cashOnItsWay(() => headOffice.current.cash.amount);
    const { cashMoved } = await api.unloadCashFromSnackMachine(fetch, headOffice.id, snackMachine.id);
    return cashMoved ? `${cashMoved.amount} unloaded` : onItsWay;
  };

  const loadSnacks = async (fetch: api.Fetch, { position, snackPile }: api.Slot) => {
    await api.loadSnacks(fetch, snackMachine.id, position, 10);
    return `10 ${snackPile.snack.name} loaded`;
  };
</script>

<article
  class={[
    'machine grid h-full content-between gap-4',
    snackMachine.error ? '[--glow:var(--color-zinc-400)]' : '[--glow:var(--color-amber-400)]',
  ]}
>
  <h3 class="sign">{sign}</h3>
  <div class="display">
    {#if snackMachine.error}
      <p class="mb-2 text-2xl">Out of order</p>
    {:else if snackMachine.current}
      <dl>
        <div>
          <dt class="text-sm">Money inside</dt>
          <dd class="text-2xl">{snackMachine.current.moneyInside.amount}</dd>
        </div>
      </dl>
    {:else}
      <p class="mb-2 animate-wait text-2xl">Please wait...</p>
    {/if}
    <Message {action} />
  </div>
  <ul class="glass grid min-h-44.5 grid-cols-3 text-center text-sm">
    {#each snackMachine.current?.slots as slot (slot.id)}
      <li class="grid content-between">
        <div class="relative h-14" aria-hidden="true">
          {#if slot.snackPile.quantity}
            <SnackPicture name={slot.snackPile.snack.name} class="absolute inset-x-0 bottom-0 mx-auto size-12" />
          {/if}
          <span class="coil absolute inset-x-0 bottom-0 h-4"></span>
        </div>
        <div class="rail px-1 pt-2 pb-3">
          <p class="mb-2">{slot.snackPile.snack.name}<br />{slot.snackPile.quantity} left</p>
          <button
            class="key office-key w-full px-1"
            aria-label="Load 10 {slot.snackPile.snack.name} into {sign}"
            disabled={!!snackMachine.error}
            onclick={() => action.queue('load snacks', (fetch) => loadSnacks(fetch, slot))}
          >
            Load 10
          </button>
        </div>
      </li>
    {/each}
  </ul>
  <div class="grid grid-cols-2 gap-3">
    <button
      class="key office-key"
      aria-label="Unload cash from {sign}"
      disabled={!snackMachine.current || !!snackMachine.error || snackMachine.current.moneyInside.amount === '¢0'}
      onclick={() => action.run('unload cash', unloadCash)}
    >
      Unload cash
    </button>
    <a class="key" aria-label="Open {sign}" href="/snack-machine/{snackMachine.id}">Open</a>
  </div>
</article>
