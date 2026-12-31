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
} from '../test/support';
import type { PageLoadEvent } from './$types';
import { load } from './+page';
import Page from './+page.svelte';

const HEAD_OFFICE = 'GET /api/management/head-office-1';
const ATM = 'GET /api/atm/atm-0001';
const SNACK_MACHINE = 'GET /api/snack-machine/snack-machine-0001';

const headOffice = (cash: string, atmIds = ['atm-0001'], snackMachineIds = ['snack-machine-0001']) => ({
  id: 'head-office-1',
  balance: { amount: '¢20' },
  cash: { amount: cash },
  atmIds,
  snackMachineIds,
  maxMachines: 2,
  cashOnItsWay: [] as string[],
});
const atm = (id: string, moneyInside: string) => ({
  id,
  moneyInside: { amount: moneyInside },
  moneyCharged: { amount: '¢0' },
});
const snackMachine = (id: string, moneyInside: string, quantity = 10) => ({
  id,
  moneyInside: { amount: moneyInside },
  moneyInTransaction: { amount: '¢0' },
  slots: [{ id: 'slot-1', position: 2, snackPile: { snack: { name: 'Soda' }, price: '$2.50', quantity } }],
});

describe('start page', () => {
  let answers: Record<string, unknown>;
  let fetchMock: ReturnType<typeof serve>;
  let page: Record<string, unknown>;

  const open = async () => {
    const data = await load({ fetch: fetchMock } as unknown as PageLoadEvent);
    page = mount(Page, { target: document.body, props: { data, params: {} } });
    flushSync();
  };
  const cards = () =>
    [...document.querySelectorAll('article')].map((card) =>
      ['h3', '.display'].map((part) => card.querySelector(part)?.textContent.replaceAll(/\s+/g, ' ').trim()).join(': '),
    );
  const headOfficeDisplays = () => textIn('section dl');

  beforeEach(() => {
    localStorage.setItem('headOfficeId', 'head-office-1');
    answers = {
      [HEAD_OFFICE]: headOffice('$264.60'),
      [ATM]: atm('atm-0001', '$1.00'),
      [SNACK_MACHINE]: snackMachine('snack-machine-0001', '$3.00'),
    };
    fetchMock = serve(answers);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(async () => {
    await unmount(page);
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('should open at once and show each machine when its state arrives', async () => {
    const slow = Promise.withResolvers<unknown>();
    answers[ATM] = slow.promise;

    await open();

    expect(headOfficeDisplays()).toBe('Balance from ATM fees ¢20 Cash for the ATMs $264.60');
    await vi.waitFor(() =>
      expect(cards()).toStrictEqual(['ATM 0001: Please wait...', 'Snack machine 0001: Money inside $3.00']),
    );
    slow.resolve(atm('atm-0001', '$1.00'));
    await vi.waitFor(() => expect(cards()[0]).toBe('ATM 0001: Money inside $1.00'));
  });

  it('should load everything in one trace', async () => {
    const spans = recordSpans();

    await open();
    await vi.waitFor(() => expect(cards().join()).not.toContain('Please wait'));

    expect(spans.map(({ name }) => name).sort()).toStrictEqual(['GET', 'GET', 'GET', 'open /']);
    expect(new Set(spans.map((span) => span.spanContext().traceId)).size).toBe(1);
  });

  it('should trace each press under its name', async () => {
    await open();
    await vi.waitFor(() => expect(cards().join()).not.toContain('Please wait'));
    const spans = recordSpans();

    button('Add ATM').click();
    button('Add snack machine').click();
    button('Load cash into ATM 0001').click();
    button('Load 10 Soda into Snack machine 0001').click();
    button('Unload cash from Snack machine 0001').click();

    await vi.waitFor(() =>
      expect(traceNames(spans).sort()).toStrictEqual([
        'add ATM',
        'add snack machine',
        'load cash',
        'load snacks',
        'unload cash',
      ]),
    );
  });

  it('should show only the machine that cannot be loaded as out of order', async () => {
    answers[ATM] = lost;

    await open();

    await vi.waitFor(() =>
      expect(cards()).toStrictEqual(['ATM 0001: Out of order', 'Snack machine 0001: Money inside $3.00']),
    );
  });

  it('should show what changes in the head office and its machines', async () => {
    await open();
    expect(FakeEventSource.last.url).toMatch(/=head-office-1,atm-0001,snack-machine-0001$/);

    answers[HEAD_OFFICE] = headOffice('¢0');
    answers[ATM] = atm('atm-0001', '$265.60');
    answers[SNACK_MACHINE] = snackMachine('snack-machine-0001', '$5.50', 9);
    for (const id of ['head-office-1', 'atm-0001', 'snack-machine-0001']) {
      FakeEventSource.last.tell(id);
    }

    await vi.waitFor(() =>
      expect(cards()).toStrictEqual(['ATM 0001: Money inside $265.60', 'Snack machine 0001: Money inside $5.50']),
    );
    expect(headOfficeDisplays()).toContain('Cash for the ATMs ¢0');
    expect(document.body.textContent).toContain('9 left');
  });

  it('should show the head office as out of order when it cannot be loaded again', async () => {
    await open();
    answers[HEAD_OFFICE] = refuse(502, 'Bad Gateway');

    FakeEventSource.last.tell('head-office-1');

    await vi.waitFor(() =>
      expect(headOfficeDisplays()).toBe('Balance from ATM fees Out of order Cash for the ATMs Out of order'),
    );
  });

  it.each([
    {
      name: 'ATM',
      path: 'add-atm',
      id: 'atm-0002',
      full: headOffice('$264.60', ['atm-0001', 'atm-0002']),
      state: { 'GET /api/atm/atm-0002': atm('atm-0002', '$22.00') },
      other: 'snack machine',
    },
    {
      name: 'snack machine',
      path: 'add-snack-machine',
      id: 'snack-machine-0002',
      full: headOffice('$264.60', ['atm-0001'], ['snack-machine-0001', 'snack-machine-0002']),
      state: { 'GET /api/snack-machine/snack-machine-0002': snackMachine('snack-machine-0002', '$22.00') },
      other: 'ATM',
    },
  ])(
    'should add a $name and take the empty place away at the limit',
    async ({ name, path, id, full, state, other }) => {
      await open();
      answers[`POST /api/management/head-office-1/${path}`] = () => {
        Object.assign(answers, state, { [HEAD_OFFICE]: full });
        return { id };
      };

      button(`Add ${name}`).click();

      await vi.waitFor(() => expect(cards()).toHaveLength(3));
      expect(cards().join(', ').toLowerCase()).toContain(`${name} 0002: `.toLowerCase());
      await vi.waitFor(() => expect(document.body.textContent).toContain('$22.00'));
      expect(FakeEventSource.last.url).toContain(id);
      expect(() => button(`Add ${name}`)).toThrow('there should be');
      expect(button(`Add ${other}`)).toBeDefined();
    },
  );

  it('should say what was added while there are places left', async () => {
    answers[HEAD_OFFICE] = headOffice('$264.60', []);
    await open();
    answers['POST /api/management/head-office-1/add-atm'] = { id: 'atm-0001' };

    button('Add ATM').click();

    await vi.waitFor(() => expect(message('Add ATM')).toBe('Added ATM 0001'));
  });

  it('should say why nothing was added', async () => {
    await open();
    answers['POST /api/management/head-office-1/add-atm'] = refuse(400, 'The head office has expired');

    button('Add ATM').click();

    await vi.waitFor(() => expect(message('Add ATM')).toBe('The head office has expired'));
  });

  describe.each([
    {
      move: 'Load cash into ATM 0001',
      machine: 'atm-0001',
      path: 'load-cash-to-atm/atm-0001',
      from: { [HEAD_OFFICE]: headOffice('¢0') },
      to: { [ATM]: atm('atm-0001', '$9.00') },
      done: 'loaded',
    },
    {
      move: 'Unload cash from Snack machine 0001',
      machine: 'snack-machine-0001',
      path: 'unload-cash-from-snack-machine/snack-machine-0001',
      from: { [SNACK_MACHINE]: snackMachine('snack-machine-0001', '¢0') },
      to: { [HEAD_OFFICE]: headOffice('$9.00') },
      done: 'unloaded',
    },
  ])('$move', ({ move, machine, path, from, to, done }) => {
    it.each([
      ['the cash that moved', { cashMoved: { amount: '$528.20' } }, `$528.20 ${done}`],
      [
        'why it failed',
        refuse(400, 'Cannot unload money during transaction'),
        'Cannot unload money during transaction',
      ],
    ])('should show %s and the new amounts', async (_description, answer, text) => {
      await open();
      await vi.waitFor(() => expect(button(move).disabled).toBe(false));
      answers[`POST /api/management/head-office-1/${path}`] = () => {
        Object.assign(answers, from, to);
        return answer;
      };

      button(move).click();

      await vi.waitFor(() => expect(message(move)).toBe(text));
      await vi.waitFor(() => expect(document.body.textContent).toContain('$9.00'));
      expect(document.body.textContent).toContain('¢0');
    });

    it('should say that the cash is on its way until the move ends, whatever happens to the other cash', async () => {
      await open();
      await vi.waitFor(() => expect(button(move).disabled).toBe(false));
      answers[`POST /api/management/head-office-1/${path}`] = () => {
        answers[HEAD_OFFICE] = { ...headOffice('$5.00'), cashOnItsWay: [machine] };
        return { cashMoved: null };
      };

      button(move).click();

      await vi.waitFor(() => expect(message(move)).toBe('The cash is on its way'));
      answers[HEAD_OFFICE] = { ...headOffice('$7.00'), cashOnItsWay: [machine] };
      FakeEventSource.last.tell('head-office-1');
      await vi.waitFor(() => expect(headOfficeDisplays()).toContain('$7.00'));
      expect(message(move)).toBe('The cash is on its way');
      answers[HEAD_OFFICE] = headOffice('$9.00');
      FakeEventSource.last.tell('head-office-1');
      await vi.waitFor(() => expect(headOfficeDisplays()).toContain('$9.00'));
      expect(message(move)).toBe('');
    });
  });

  it('should say that cash is on its way when somebody else moves it, next to the answer of a press', async () => {
    answers[HEAD_OFFICE] = { ...headOffice('¢0'), cashOnItsWay: ['snack-machine-0001'] };
    answers['PATCH /api/snack-machine/snack-machine-0001/load-snacks'] = null;

    await open();

    await vi.waitFor(() =>
      expect(cards()).toStrictEqual([
        'ATM 0001: Money inside $1.00',
        'Snack machine 0001: Money inside $3.00 The cash is on its way',
      ]),
    );
    button('Load 10 Soda into Snack machine 0001').click();
    await vi.waitFor(() =>
      expect(message('Load 10 Soda into Snack machine 0001')).toBe('10 Soda loaded The cash is on its way'),
    );
  });

  it('should offer no cash move that cannot move anything', async () => {
    answers[HEAD_OFFICE] = headOffice('¢0');
    answers[SNACK_MACHINE] = snackMachine('snack-machine-0001', '¢0');

    await open();

    await vi.waitFor(() =>
      expect(cards()).toStrictEqual([expect.stringContaining('$1.00'), expect.stringContaining('¢0')]),
    );
    expect(button('Unload cash from Snack machine 0001').disabled).toBe(true);
    expect(button('Load cash into ATM 0001').disabled).toBe(true);
  });

  it('should offer nothing at a machine that is unknown or out of order, except to open it', async () => {
    const enabled = () => [...document.querySelectorAll<HTMLButtonElement>('article button:enabled')].length;
    await open();
    expect(enabled()).toBe(0);
    await vi.waitFor(() => expect(enabled()).toBe(3));

    Object.assign(answers, { [ATM]: lost, [SNACK_MACHINE]: lost });
    FakeEventSource.last.emit('open');

    await vi.waitFor(() => expect(enabled()).toBe(0));
  });

  it('should load snacks into the position of the slot', async () => {
    await open();
    await vi.waitFor(() => expect(cards()[1]).toContain('$3.00'));
    answers['PATCH /api/snack-machine/snack-machine-0001/load-snacks'] = () => {
      answers[SNACK_MACHINE] = snackMachine('snack-machine-0001', '$3.00', 20);
      return null;
    };

    button('Load 10 Soda into Snack machine 0001').click();

    await vi.waitFor(() => expect(message('Load 10 Soda into Snack machine 0001')).toBe('10 Soda loaded'));
    await vi.waitFor(() => expect(document.body.textContent).toContain('20 left'));
    expect(sent(fetchMock)).toStrictEqual([
      'PATCH /api/snack-machine/snack-machine-0001/load-snacks {"position":2,"quantity":10}',
    ]);
  });

  it('should count every press on "Load 10"', async () => {
    answers['PATCH /api/snack-machine/snack-machine-0001/load-snacks'] = null;
    await open();
    await vi.waitFor(() => expect(document.body.textContent).toContain('10 left'));

    button('Load 10 Soda into Snack machine 0001').click();
    button('Load 10 Soda into Snack machine 0001').click();

    await vi.waitFor(() => expect(sent(fetchMock)).toHaveLength(2));
  });
});
