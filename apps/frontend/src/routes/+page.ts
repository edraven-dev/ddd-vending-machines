import { getHeadOffice } from '#lib/api.ts';
import { openHeadOffice } from '#lib/head-office.ts';
import { Resource } from '#lib/resource.svelte.ts';
import type { PageLoadEvent } from './$types';

export const load = async ({ fetch }: PageLoadEvent) => {
  const headOffice = await openHeadOffice(fetch);
  return { headOffice: new Resource(headOffice.id, getHeadOffice, headOffice) };
};
