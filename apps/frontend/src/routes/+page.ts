import { getAtm, getHeadOffice, getSnackMachine } from '#lib/api.ts';
import { openHeadOffice } from '#lib/head-office.ts';
import { Resource, resourcesOf } from '#lib/resource.svelte.ts';
import { traced } from '#lib/tracing.ts';
import type { PageLoadEvent } from './$types';

export const load = ({ fetch }: PageLoadEvent) =>
  traced('open /', fetch, async (fetch) => {
    const headOffice = await openHeadOffice(fetch);
    const atmOf = resourcesOf(getAtm);
    const snackMachineOf = resourcesOf(getSnackMachine);
    // Nobody waits for the machines, so the page opens at once
    headOffice.atmIds.forEach((id) => atmOf(id, fetch));
    headOffice.snackMachineIds.forEach((id) => snackMachineOf(id, fetch));
    return { headOffice: new Resource(headOffice.id, getHeadOffice, headOffice), atmOf, snackMachineOf };
  });
