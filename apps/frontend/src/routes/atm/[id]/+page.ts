import { getAtm } from '#lib/api.ts';
import { Resource } from '#lib/resource.svelte.ts';
import { traced } from '#lib/tracing.ts';
import type { PageLoadEvent } from './$types';

export const load = ({ fetch, params }: PageLoadEvent) =>
  traced('open /atm/[id]', fetch, async (fetch) => {
    const atm = await getAtm(fetch, params.id);
    return { atm: new Resource(atm.id, getAtm, atm) };
  });
