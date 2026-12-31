import { flushSync, mount, unmount } from 'svelte';
import {
  button,
  FakeEventSource,
  lost,
  message,
  recordSpans,
  refuse,
  sent,
  serve,
  textIn,
  traceNames,
} from '../../../test/support';
import type { PageLoadEvent } from './$types';
import { load } from './+page';
import Page from './+page.svelte';

const SNACK_MACHINE = 'GET /api/snack-machine/snack-machine-0001';
const INSERT_MONEY = 'POST /api/snack-machine/snack-machine-0001/insert-money';
const BUY_SNACK = 'POST /api/snack-machine/snack-machine-0001/buy-snack';
const RETURN_MONEY = 'POST /api/snack-machine/snack-machine-0001/return-money';
const SODA = 'Buy Soda for $2.50';

const slot = (position: number, name: string, quantity = 10) => ({
  id: `slot-${position}`,
  position,
  snackPile: { snack: { name }, price: '$2.50', quantity },
});
// Soda is the first slot, but its position is 2
const snackMachine = (inserted: string, sodas = 10) => ({
  id: 'snack-machine-0001',
  moneyInside: { amount: '$263.60' },
  moneyInTransaction: { amount: inserted },
  slots: [slot(2, 'Soda', sodas), slot(1, 'Chocolate')],
});

describe('snack machine page', () => {
  let answers: Record<string, unknown>;
  let fetchMock: ReturnType<typeof serve>;
  let page: Record<string, unknown>;

  const loadEvent = () => ({ fetch: fetchMock, params: { id: 'snack-machine-0001' } }) as unknown as PageLoadEvent;
  const pickUp = () => document.querySelectorAll('[data-label=Pick-up] svg').length;
  const change = () => textIn('[data-label=Change]');

  beforeEach(async () => {
    answers = { [SNACK_MACHINE]: snackMachine('¢0') };
    fetchMock = serve(answers);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('EventSource', FakeEventSource);
    page = mount(Page, {
      target: document.body,
      props: { data: await load(loadEvent()), params: { id: 'snack-machine-0001' } },
    });
    flushSync();
  });

  afterEach(async () => {
    await unmount(page);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('should not open for an unknown snack machine', async () => {
    answers[SNACK_MACHINE] = refuse(404, 'Snack machine with id snack-machine-0001 not found');

    await expect(load(loadEvent())).rejects.toMatchObject({ status: 404 });
  });

  it('should trace the opening of the page and each press under its name', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const spans = recordSpans();
    answers[INSERT_MONEY] = null;

    await load(loadEvent());
    button('Insert $1').click();
    button(SODA).click();
    await vi.waitFor(() => expect(traceNames(spans)).toHaveLength(3));
    vi.advanceTimersByTime(400);
    button('Return money').click();

    await vi.waitFor(() =>
      expect(traceNames(spans)).toStrictEqual([
        'open /snack-machine/[id]',
        'insert money',
        'buy snack',
        'return money',
      ]),
    );
  });

  it('should insert every coin, one after the other', async () => {
    const first = Promise.withResolvers<unknown>();
    answers[INSERT_MONEY] = first.promise;

    button('Insert ¢25').click();
    button('Insert ¢25').click();
    button('Insert $20').click();

    await vi.waitFor(() => expect(sent(fetchMock)).toHaveLength(1));
    answers[INSERT_MONEY] = null;
    answers[SNACK_MACHINE] = snackMachine('$20.50');
    first.resolve(null);
    await vi.waitFor(() => expect(message(SODA)).toBe('$20 inserted'));
    expect(sent(fetchMock)).toStrictEqual([
      `${INSERT_MONEY} {"money":[0,0,1,0,0,0]}`,
      `${INSERT_MONEY} {"money":[0,0,1,0,0,0]}`,
      `${INSERT_MONEY} {"money":[0,0,0,0,0,1]}`,
    ]);
    await vi.waitFor(() => expect(textIn('.display dl')).toContain('Inserted $20.50'));
  });

  it.each([
    ['with change', '$2.50', 'Take your Soda and $2.50 change', '$2.50'],
    ['without change', '¢0', 'Take your Soda', ''],
  ])('should buy the snack at the position of its slot, %s', async (_description, amount, text, tray) => {
    answers[BUY_SNACK] = () => {
      answers[SNACK_MACHINE] = snackMachine('¢0', 9);
      return { moneyReturned: { amount } };
    };

    button(SODA).click();

    await vi.waitFor(() => expect(message(SODA)).toBe(text));
    expect(pickUp()).toBe(1);
    expect(change()).toBe(tray);
    expect(sent(fetchMock)).toStrictEqual([`${BUY_SNACK} {"position":2}`]);
    await vi.waitFor(() => expect(document.body.textContent).toContain('9 left'));
  });

  it('should empty the pick-up and the change only for new money', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    answers[BUY_SNACK] = { moneyReturned: { amount: '$2.50' } };
    button(SODA).click();
    await vi.waitFor(() => expect(message(SODA)).toBe('Take your Soda and $2.50 change'));

    answers[BUY_SNACK] = refuse(400, 'Not enough money inserted to buy a snack');
    vi.advanceTimersByTime(400);
    button(SODA).click();
    await vi.waitFor(() => expect(message(SODA)).toBe('Not enough money inserted to buy a snack'));
    expect([pickUp(), change()]).toStrictEqual([1, '$2.50']);

    answers[RETURN_MONEY] = { moneyReturned: { amount: '¢0' } };
    vi.advanceTimersByTime(400);
    button('Return money').click();
    await vi.waitFor(() => expect(message(SODA)).toBe('No money inserted'));
    expect([pickUp(), change()]).toStrictEqual([1, '$2.50']);

    answers[INSERT_MONEY] = null;
    button('Insert $1').click();
    await vi.waitFor(() => expect(message(SODA)).toBe('$1 inserted'));
    expect([pickUp(), change()]).toStrictEqual([0, '']);
  });

  it('should ask the server on Return, which may have money that the page does not know of', async () => {
    answers[RETURN_MONEY] = { moneyReturned: { amount: '$1.00' } };

    button('Return money').click();
    button('Return money').click();

    await vi.waitFor(() => expect(message(SODA)).toBe('Take back your $1.00'));
    expect([pickUp(), change()]).toStrictEqual([0, '$1.00']);
    expect(sent(fetchMock)).toHaveLength(1);
  });

  it('should buy once with a double click, after the coins before it', async () => {
    Object.assign(answers, { [INSERT_MONEY]: null, [BUY_SNACK]: { moneyReturned: { amount: '¢0' } } });

    button('Insert $1').click();
    button(SODA).click();
    button(SODA).click();

    await vi.waitFor(() => expect(message(SODA)).toBe('Take your Soda'));
    button(SODA).click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(sent(fetchMock)).toStrictEqual([`${INSERT_MONEY} {"money":[0,0,0,1,0,0]}`, `${BUY_SNACK} {"position":2}`]);
  });

  it('should not sell what is sold out', async () => {
    answers[SNACK_MACHINE] = snackMachine('¢0', 0);

    FakeEventSource.last.tell('snack-machine-0001');

    await vi.waitFor(() => expect(button(SODA).disabled).toBe(true));
    expect(button('Buy Chocolate for $2.50').disabled).toBe(false);
  });

  it('should show the right amount after a lost answer', async () => {
    Object.assign(answers, { [INSERT_MONEY]: lost, [SNACK_MACHINE]: snackMachine('$20.00') });

    button('Insert $20').click();

    await vi.waitFor(() => expect(message(SODA)).toBe('The server cannot be reached'));
    await vi.waitFor(() => expect(textIn('.display dl')).toContain('Inserted $20.00'));
  });

  it('should show that it is out of order', async () => {
    answers[SNACK_MACHINE] = lost;

    FakeEventSource.last.tell('snack-machine-0001');

    await vi.waitFor(() => expect(textIn('.display')).toContain('Out of order'));
    expect(document.body.textContent).not.toContain('$263.60');
  });
});
