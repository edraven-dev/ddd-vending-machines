<script lang="ts">
  import { Action } from './action.svelte';
  import type { addAtm, Fetch, HeadOffice } from './api';
  import { machineSign } from './machine-sign';
  import Message from './message.svelte';
  import type { Resource } from './resource.svelte';

  let { headOffice, kind, add }: { headOffice: Resource<HeadOffice>; kind: string; add: typeof addAtm } = $props();

  const action = new Action(() => [headOffice]);

  const addMachine = async (fetch: Fetch) => {
    const { id } = await add(fetch, headOffice.id);
    return `Added ${machineSign(kind, id)}`;
  };
</script>

<div
  class="relative grid h-full min-h-44 content-center justify-items-center gap-2 rounded-2xl border-2 border-dashed border-zinc-600 p-4 text-center text-zinc-400 hover:border-(--glow) hover:text-(--glow)"
>
  <button class="font-semibold before:absolute before:inset-0" onclick={() => action.run(`add ${kind}`, addMachine)}>
    <span class="block text-5xl font-light" aria-hidden="true">+</span>
    Add {kind}
  </button>
  <Message {action} />
</div>
