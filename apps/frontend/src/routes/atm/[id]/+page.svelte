<script lang="ts">
  import currency from 'currency.js';
  import { untrack } from 'svelte';
  import { Action } from '#lib/action.svelte.ts';
  import * as api from '#lib/api.ts';
  import { machineSign } from '#lib/machine-sign.ts';
  import Message from '#lib/message.svelte';
  import { keepUpToDate } from '#lib/resource.svelte.ts';
  import type { PageProps } from './$types';

  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '00'];
  const AMOUNT = /^\d{0,6}(\.\d{0,2})?$/;

  let { data }: PageProps = $props();

  const atm = untrack(() => data.atm);
  const sign = machineSign('ATM', atm.id);
  const action = new Action(() => [atm]);
  let amount = $state('');
  let cash = $state('');

  keepUpToDate(atm);

  const type = (text: string) => {
    const next = text.replace(',', '.');
    if (AMOUNT.test(next)) {
      amount = next;
    }
  };

  // The input keeps the focus, otherwise Enter on the keyboard would press the last clicked key again
  const keepFocus = (event: MouseEvent) => event.preventDefault();

  const takeMoney = async (fetch: api.Fetch) => {
    const money = currency(amount);
    // Emptied first, so that pressing Enter again doesn't take the money twice
    amount = '';
    cash = '';
    await api.takeMoney(fetch, atm.id, money.format({ symbol: '' }));
    cash = money.format();
    return `Take your ${cash}`;
  };

  const enter = (event: SubmitEvent) => {
    event.preventDefault();
    if (Number(amount) > 0) {
      void action.run('take money', takeMoney);
    }
  };
</script>

<svelte:head>
  <title>{sign}</title>
</svelte:head>

<form
  class={[
    'machine mx-auto grid max-w-md gap-5',
    atm.error ? '[--glow:var(--color-zinc-400)]' : '[--glow:var(--color-green-400)]',
  ]}
  onsubmit={enter}
>
  <h1 class="sign text-2xl">{sign}</h1>
  <div class="display">
    {#if atm.error}
      <p class="mb-4 h-10 text-2xl">Out of order</p>
    {:else}
      <dl class="mb-4 text-sm">
        <div>
          <dt>Money inside</dt>
          <dd>{atm.current.moneyInside.amount}</dd>
        </div>
        <div>
          <dt>Last charge with fee</dt>
          <dd>{atm.current.moneyCharged.amount}</dd>
        </div>
      </dl>
    {/if}
    <label class="block text-sm" for="amount">Amount</label>
    <div class="mb-3 flex items-baseline gap-2 border-b-2 border-(--glow)/40 text-4xl focus-within:border-(--glow)">
      <span aria-hidden="true">$</span>
      <input
        id="amount"
        class="w-full min-w-0 text-right outline-none placeholder:text-(--glow)/60"
        placeholder="0.00"
        inputmode="none"
        autocomplete="off"
        bind:value={() => amount, type}
        {@attach (input) => input.focus()}
      />
    </div>
    <Message {action} />
  </div>
  <div class="panel grid grid-cols-4 gap-2.5" role="group" aria-label="Keypad">
    <div class="col-span-3 grid grid-cols-3 gap-2.5">
      {#each KEYS as key (key)}
        <button
          type="button"
          class="key h-13 text-xl"
          tabindex="-1"
          aria-label={key === '.' ? 'Decimal point' : undefined}
          onmousedown={keepFocus}
          onclick={() => type(amount + key)}
        >
          {key}
        </button>
      {/each}
    </div>
    <div class="grid grid-rows-4 gap-2.5">
      <button
        type="button"
        class="key flex-col px-1 text-xs [--metal:var(--color-red-700)]"
        onmousedown={keepFocus}
        onclick={() => type('')}
      >
        <span class="text-base leading-none" aria-hidden="true">✕</span>
        Cancel
      </button>
      <button
        type="button"
        class="key flex-col px-1 text-xs text-zinc-950 [--metal:var(--color-yellow-500)]"
        onmousedown={keepFocus}
        onclick={() => type(amount.slice(0, -1))}
      >
        <span class="text-base leading-none" aria-hidden="true">&lt;</span>
        Clear
      </button>
      <button class="key row-span-2 flex-col px-1 text-xs [--metal:var(--color-green-800)]" onmousedown={keepFocus}>
        <span class="text-xl leading-tight" aria-hidden="true">◯</span>
        Enter
      </button>
    </div>
  </div>
  <div class="opening h-24" data-label="Cash" aria-hidden="true">
    {#if cash}
      <span class="banknote bundle h-16 w-44 text-xl motion-safe:animate-eject">{cash}</span>
    {/if}
  </div>
</form>
