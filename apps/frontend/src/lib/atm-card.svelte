<script lang="ts">
  import { Action } from './action.svelte';
  import { type Atm, type Fetch, type HeadOffice, isZero, loadCashToAtm } from './api';
  import CardDisplay from './card-display.svelte';
  import { cashOnItsWay } from './cash-on-its-way';
  import { machineSign } from './machine-sign';
  import type { Resource } from './resource.svelte';

  let { headOffice, atm }: { headOffice: Resource<HeadOffice>; atm: Resource<Atm | undefined> } = $props();

  const action = new Action(() => [headOffice, atm]);
  const sign = $derived(machineSign('ATM', atm.id));

  const loadCash = async (fetch: Fetch) => {
    const onItsWay = cashOnItsWay(() => atm.current?.moneyInside.amount);
    const { cashMoved } = await loadCashToAtm(fetch, headOffice.id, atm.id);
    return cashMoved ? `${cashMoved.amount} loaded` : onItsWay;
  };
</script>

<article
  class={[
    'machine grid h-full content-between gap-4',
    atm.error ? '[--glow:var(--color-zinc-400)]' : '[--glow:var(--color-green-400)]',
  ]}
>
  <h3 class="sign">{sign}</h3>
  <CardDisplay machine={atm} {action} />
  <div class="grid grid-cols-2 gap-3">
    <button
      class="key office-key"
      aria-label="Load cash into {sign}"
      disabled={!atm.current || !!atm.error || isZero(headOffice.current.cash)}
      onclick={() => action.run('load cash', loadCash)}
    >
      Load cash
    </button>
    <a class="key" aria-label="Open {sign}" href="/atm/{atm.id}">Open</a>
  </div>
</article>
