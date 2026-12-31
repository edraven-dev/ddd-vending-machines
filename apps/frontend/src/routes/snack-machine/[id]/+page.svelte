<script lang="ts">
  import { untrack } from 'svelte';
  import { Action } from '#lib/action.svelte.ts';
  import * as api from '#lib/api.ts';
  import { machineSign } from '#lib/machine-sign.ts';
  import Message from '#lib/message.svelte';
  import { keepUpToDate } from '#lib/resource.svelte.ts';
  import SnackPicture from '#lib/snack-picture.svelte';
  import type { PageProps } from './$types';

  // In the order in which insert-money counts them
  const MONEY = ['¢1', '¢10', '¢25', '$1', '$5', '$20'];

  let { data }: PageProps = $props();

  const snackMachine = untrack(() => data.snackMachine);
  const sign = machineSign('Snack machine', snackMachine.id);
  const action = new Action(() => [snackMachine]);
  let snack = $state('');
  let change = $state('');

  keepUpToDate(snackMachine);

  const insertMoney = async (fetch: api.Fetch, inserted: string) => {
    const counts = MONEY.map((money) => (money === inserted ? 1 : 0));
    await api.insertMoney(fetch, snackMachine.id, counts);
    snack = '';
    change = '';
    return `${inserted} inserted`;
  };

  const buySnack = async (fetch: api.Fetch, { position, snackPile }: api.Slot) => {
    const { moneyReturned } = await api.buySnack(fetch, snackMachine.id, position);
    snack = snackPile.snack.name;
    change = moneyReturned.amount === '¢0' ? '' : moneyReturned.amount;
    return `Take your ${snack}${change && ` and ${change} change`}`;
  };

  const returnMoney = async (fetch: api.Fetch) => {
    const { moneyReturned } = await api.returnMoney(fetch, snackMachine.id);
    if (moneyReturned.amount === '¢0') {
      return 'No money inserted';
    }
    change = moneyReturned.amount;
    return `Take back your ${change}`;
  };
</script>

<svelte:head>
  <title>{sign}</title>
</svelte:head>

<div
  class={[
    'machine mx-auto flex max-w-3xl flex-col gap-5 md:grid md:grid-cols-[1fr_16rem] md:grid-rows-[auto_auto_1fr_auto]',
    snackMachine.error ? '[--glow:var(--color-zinc-400)]' : '[--glow:var(--color-amber-400)]',
  ]}
>
  <h1 class="sign text-lg sm:text-2xl md:col-span-2">{sign}</h1>
  <div class="display max-md:sticky max-md:top-2 max-md:z-10 md:col-start-2">
    {#if snackMachine.error}
      <p class="mb-2 h-13 text-2xl">Out of order</p>
    {:else}
      <dl>
        <div class="text-2xl">
          <dt>Inserted</dt>
          <dd>{snackMachine.current.moneyInTransaction.amount}</dd>
        </div>
        <div class="text-sm">
          <dt>Money inside</dt>
          <dd>{snackMachine.current.moneyInside.amount}</dd>
        </div>
      </dl>
    {/if}
    <Message {action} />
  </div>
  <ul class="glass md:col-start-1 md:row-span-2 md:row-start-2">
    {#each snackMachine.current.slots as slot (slot.id)}
      <li>
        <div class="relative grid h-16 grid-cols-5 items-end justify-items-center px-2 md:h-20" aria-hidden="true">
          {#each { length: Math.min(slot.snackPile.quantity, 5) }}
            <SnackPicture name={slot.snackPile.snack.name} class="size-12 md:size-16" />
          {/each}
          <span class="coil absolute inset-x-0 bottom-0 h-4"></span>
        </div>
        <div class="rail flex items-center gap-3 px-2 py-1.5">
          <span class="rounded-sm bg-(--glow) px-2 font-mono font-bold text-black">{slot.position}</span>
          <p class="mr-auto text-sm">
            {slot.snackPile.snack.name}<br />
            {slot.snackPile.price} · {slot.snackPile.quantity} left
          </p>
          <button
            class="key w-16"
            aria-label="Buy {slot.snackPile.snack.name} for {slot.snackPile.price}"
            disabled={slot.snackPile.quantity === 0}
            onclick={() => action.run('buy snack', (fetch) => buySnack(fetch, slot))}
          >
            Buy
          </button>
        </div>
      </li>
    {/each}
  </ul>
  <div class="panel grid grid-rows-[auto_auto_1fr] gap-4 p-4 md:col-start-2 md:row-span-2 md:row-start-3">
    <div class="grid grid-cols-3 place-items-center gap-3" role="group" aria-label="Coins and notes">
      {#each MONEY as money, index (money)}
        <button
          class={['coin size-13 [--metal:var(--color-amber-700)]', 'coin size-12', 'coin size-15'][index] ?? 'banknote'}
          onclick={() => action.queue('insert money', (fetch) => insertMoney(fetch, money))}
        >
          <span class="sr-only">Insert</span>
          {money}
        </button>
      {/each}
    </div>
    <button class="key" onclick={() => action.run('return money', returnMoney)}>Return money</button>
    <div class="opening h-24 self-end" data-label="Change" aria-hidden="true">
      {#if change}
        <span
          class={[
            change.startsWith('¢') ? 'coin size-14' : 'banknote bundle mb-2 h-12 w-32',
            'self-end motion-safe:animate-drop',
          ]}
        >
          {change}
        </span>
      {/if}
    </div>
  </div>
  <div class="opening h-28 md:col-start-1 md:row-start-4" data-label="Pick-up" aria-hidden="true">
    {#if snack}
      <SnackPicture name={snack} class="size-20 self-end motion-safe:animate-drop" />
    {/if}
  </div>
</div>
