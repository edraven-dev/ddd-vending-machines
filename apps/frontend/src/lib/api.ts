import { error } from '@sveltejs/kit';

export type Fetch = (path: string, init: RequestInit) => Promise<Response>;

export interface Money {
  amount: string;
}

export const isZero = ({ amount }: Money): boolean => amount === '¢0';

export interface HeadOffice {
  id: string;
  balance: Money;
  cash: Money;
  atmIds: string[];
  snackMachineIds: string[];
  maxMachines: number;
  /** The machines whose cash move has not ended */
  cashOnItsWay: string[];
}

export interface Atm {
  id: string;
  moneyInside: Money;
  moneyCharged: Money;
}

export interface Slot {
  id: string;
  position: number;
  snackPile: { snack: { name: string }; price: string; quantity: number };
}

export interface SnackMachine {
  id: string;
  moneyInside: Money;
  moneyInTransaction: Money;
  slots: Slot[];
}

// Nest answers { message: string | string[] }, a proxy in front of it may answer HTML
const messageOf = async (response: Response): Promise<string> => {
  const body: { message?: string | string[] } | null = await response.json().catch(() => null);
  return [body?.message ?? `The server answered with status ${response.status}`].flat().join(', ');
};

const request = async (fetch: Fetch, path: string, init: RequestInit) => {
  const response = await fetch(`/api/${path}`, init).catch(() => error(503, 'The server cannot be reached'));
  if (!response.ok) {
    error(response.status, await messageOf(response));
  }
  return response.status === 204 ? undefined : response.json();
};

// Not from the browser's cache, because a restored tab would show old amounts
const get = (fetch: Fetch, path: string) =>
  request(fetch, path, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });

// Without a time limit, because the server would go on with the change anyway
const send = (fetch: Fetch, method: string, path: string, body?: object) =>
  request(fetch, path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const createHeadOffice = (fetch: Fetch): Promise<HeadOffice> => send(fetch, 'POST', 'management');
export const getHeadOffice = (fetch: Fetch, id: string): Promise<HeadOffice> => get(fetch, `management/${id}`);
export const addAtm = (fetch: Fetch, id: string): Promise<{ id: string }> =>
  send(fetch, 'POST', `management/${id}/add-atm`);
export const addSnackMachine = (fetch: Fetch, id: string): Promise<{ id: string }> =>
  send(fetch, 'POST', `management/${id}/add-snack-machine`);

/** null if the cash gets there later */
type CashMoved = { cashMoved: Money | null };
export const loadCashToAtm = (fetch: Fetch, id: string, atmId: string): Promise<CashMoved> =>
  send(fetch, 'POST', `management/${id}/load-cash-to-atm/${atmId}`);
export const unloadCashFromSnackMachine = (fetch: Fetch, id: string, snackMachineId: string): Promise<CashMoved> =>
  send(fetch, 'POST', `management/${id}/unload-cash-from-snack-machine/${snackMachineId}`);

export const getAtm = (fetch: Fetch, id: string): Promise<Atm> => get(fetch, `atm/${id}`);
export const takeMoney = (fetch: Fetch, id: string, amount: string): Promise<void> =>
  send(fetch, 'POST', `atm/${id}/take-money`, { amount });

export const getSnackMachine = (fetch: Fetch, id: string): Promise<SnackMachine> => get(fetch, `snack-machine/${id}`);
export const insertMoney = (fetch: Fetch, id: string, money: number[]): Promise<void> =>
  send(fetch, 'POST', `snack-machine/${id}/insert-money`, { money });
export const buySnack = (fetch: Fetch, id: string, position: number): Promise<{ moneyReturned: Money }> =>
  send(fetch, 'POST', `snack-machine/${id}/buy-snack`, { position });
export const returnMoney = (fetch: Fetch, id: string): Promise<{ moneyReturned: Money }> =>
  send(fetch, 'POST', `snack-machine/${id}/return-money`);
export const loadSnacks = (fetch: Fetch, id: string, position: number, quantity: number): Promise<void> =>
  send(fetch, 'PATCH', `snack-machine/${id}/load-snacks`, { position, quantity });
