import { getSnackMachine } from '#lib/api.ts';
import { Resource } from '#lib/resource.svelte.ts';
import { traced } from '#lib/tracing.ts';
import type { PageLoadEvent } from './$types';

export const load = ({ fetch, params }: PageLoadEvent) =>
  traced('open /snack-machine/[id]', fetch, async (fetch) => {
    const snackMachine = await getSnackMachine(fetch, params.id);
    return { snackMachine: new Resource(snackMachine.id, getSnackMachine, snackMachine) };
  });
