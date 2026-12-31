import { getAtm } from '#lib/api.ts';
import { Resource } from '#lib/resource.svelte.ts';
import type { PageLoadEvent } from './$types';

export const load = async ({ fetch, params }: PageLoadEvent) => {
  const atm = await getAtm(fetch, params.id);
  return { atm: new Resource(atm.id, getAtm, atm) };
};
