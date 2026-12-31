import { getSnackMachine } from '#lib/api.ts';
import { Resource } from '#lib/resource.svelte.ts';
import type { PageLoadEvent } from './$types';

export const load = async ({ fetch, params }: PageLoadEvent) => {
  const snackMachine = await getSnackMachine(fetch, params.id);
  return { snackMachine: new Resource(snackMachine.id, getSnackMachine, snackMachine) };
};
