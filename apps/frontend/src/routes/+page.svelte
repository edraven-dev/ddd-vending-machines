<script lang="ts">
  import { untrack } from 'svelte';
  import AddCard from '#lib/add-card.svelte';
  import { addAtm, addSnackMachine, getAtm, getSnackMachine } from '#lib/api.ts';
  import AtmCard from '#lib/atm-card.svelte';
  import { keepUpToDate, resourcesOf } from '#lib/resource.svelte.ts';
  import SnackMachineCard from '#lib/snack-machine-card.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const headOffice = untrack(() => data.headOffice);
  const atmOf = resourcesOf(getAtm);
  const snackMachineOf = resourcesOf(getSnackMachine);
  const atms = $derived(headOffice.current.atmIds.map(atmOf));
  const snackMachines = $derived(headOffice.current.snackMachineIds.map(snackMachineOf));

  keepUpToDate(headOffice, () => [...atms, ...snackMachines]);
</script>

<svelte:head>
  <title>Head office</title>
</svelte:head>

{#snippet amount(name: string, amount: string)}
  <div class="display flex flex-wrap items-baseline justify-between gap-x-4">
    <dt class="text-sm">{name}</dt>
    <dd class="text-2xl">{headOffice.error ? 'Out of order' : amount}</dd>
  </div>
{/snippet}

{#snippet heading(kind: string, count: number)}
  <div class="mt-10 mb-4 flex items-baseline gap-4">
    <h2 class="text-xl font-bold">{kind}</h2>
    <span class="text-zinc-400">{count} of {headOffice.current.maxMachines}</span>
  </div>
{/snippet}

<section
  class={['machine grid gap-4', headOffice.error ? '[--glow:var(--color-zinc-400)]' : '[--glow:var(--color-sky-400)]']}
>
  <h1 class="sign text-lg sm:text-2xl">Head office</h1>
  <dl class="grid gap-4 sm:grid-cols-2">
    {@render amount('Balance from ATM fees', headOffice.current.balance.amount)}
    {@render amount('Cash for the ATMs', headOffice.current.cash.amount)}
  </dl>
</section>

<section>
  {@render heading('ATMs', atms.length)}
  <ul class="grid gap-5 sm:auto-rows-fr sm:grid-cols-2 lg:grid-cols-3">
    {#each atms as atm (atm.id)}
      <li class="animate-arrive"><AtmCard {headOffice} {atm} /></li>
    {/each}
    {#if atms.length < headOffice.current.maxMachines}
      <li class="[--glow:var(--color-green-400)]">
        <AddCard {headOffice} kind="ATM" add={addAtm} />
      </li>
    {/if}
  </ul>
</section>

<section>
  {@render heading('Snack machines', snackMachines.length)}
  <ul class="grid gap-5 sm:auto-rows-fr sm:grid-cols-2 lg:grid-cols-3">
    {#each snackMachines as snackMachine (snackMachine.id)}
      <li class="animate-arrive"><SnackMachineCard {headOffice} {snackMachine} /></li>
    {/each}
    {#if snackMachines.length < headOffice.current.maxMachines}
      <li class="[--glow:var(--color-amber-400)]">
        <AddCard {headOffice} kind="snack machine" add={addSnackMachine} />
      </li>
    {/if}
  </ul>
</section>
