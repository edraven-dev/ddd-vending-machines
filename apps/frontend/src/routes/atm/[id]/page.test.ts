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

const ATM = 'GET /api/atm/atm-0001';
const TAKE_MONEY = 'POST /api/atm/atm-0001/take-money';

const atm = (moneyInside: string, moneyCharged = '¢0') => ({
  id: 'atm-0001',
  moneyInside: { amount: moneyInside },
  moneyCharged: { amount: moneyCharged },
});

describe('ATM page', () => {
  let answers: Record<string, unknown>;
  let fetchMock: ReturnType<typeof serve>;
  let page: Record<string, unknown>;

  const loadEvent = () => ({ fetch: fetchMock, params: { id: 'atm-0001' } }) as unknown as PageLoadEvent;
  const input = () => document.querySelector('input') as HTMLInputElement;
  const type = (amount: string) => {
    input().value = amount;
    input().dispatchEvent(new Event('input', { bubbles: true }));
  };
  const enter = () => button('Enter').click();

  beforeEach(async () => {
    answers = { [ATM]: atm('$100.00') };
    fetchMock = serve(answers);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('EventSource', FakeEventSource);
    page = mount(Page, {
      target: document.body,
      props: { data: await load(loadEvent()), params: { id: 'atm-0001' } },
    });
    flushSync();
  });

  afterEach(async () => {
    await unmount(page);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('should not open for an unknown ATM', async () => {
    answers[ATM] = refuse(404, 'Atm with id atm-0001 not found');

    await expect(load(loadEvent())).rejects.toMatchObject({
      status: 404,
      body: { message: 'Atm with id atm-0001 not found' },
    });
  });

  it('should trace the opening of the page and a withdrawal', async () => {
    const spans = recordSpans();
    answers[TAKE_MONEY] = null;

    await load(loadEvent());
    type('20');
    enter();

    await vi.waitFor(() => expect(traceNames(spans)).toStrictEqual(['open /atm/[id]', 'take money']));
  });

  it('should write the keys into the input and keep the focus there', () => {
    for (const key of ['1', '2', 'Decimal point', '5', '00', '0', 'Clear']) {
      button(key).click();
    }
    flushSync();

    expect(input().value).toBe('12.5');
    expect(document.activeElement).toBe(input());
    expect(button('1').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
    button('Cancel').click();
    flushSync();
    expect(input().value).toBe('');
  });

  it.each([
    ['12,5', '12.5'],
    ['12.345', ''],
    ['-5', ''],
    ['abc', ''],
  ])('should make "%s" in the input "%s"', async (typed, value) => {
    type(typed);

    await vi.waitFor(() => expect(input().value).toBe(value));
  });

  it.each(['', '0', '.'])('should send nothing for the amount "%s"', async (amount) => {
    type(amount);

    enter();

    await new Promise((resolve) => setTimeout(resolve));
    expect(sent(fetchMock)).toStrictEqual([]);
  });

  it('should take the money and show the notes until the next withdrawal', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    answers[TAKE_MONEY] = () => {
      answers[ATM] = atm('$79.90', '$20.31');
      return null;
    };
    type('20.1');

    enter();

    await vi.waitFor(() => expect(message('Enter')).toBe('Take your $20.10'));
    await vi.waitFor(() => expect(textIn('.display dl')).toBe('Money inside $79.90 Last charge with fee $20.31'));
    expect(textIn('.opening')).toBe('$20.10');
    expect(sent(fetchMock)).toStrictEqual([`${TAKE_MONEY} {"amount":"20.10"}`]);

    answers[TAKE_MONEY] = refuse(400, 'Not enough money');
    type('500');
    vi.advanceTimersByTime(400);
    enter();

    await vi.waitFor(() => expect(message('Enter')).toBe('Not enough money'));
    expect(textIn('.opening')).toBe('');
  });

  it('should take the money once and keep what is typed meanwhile', async () => {
    const taken = Promise.withResolvers<unknown>();
    answers[TAKE_MONEY] = taken.promise;
    type('20');

    enter();
    await vi.waitFor(() => expect(input().value).toBe(''));
    enter();
    button('5').click();
    enter();
    taken.resolve(null);

    await vi.waitFor(() => expect(message('Enter')).toBe('Take your $20.00'));
    expect(input().value).toBe('5');
    expect(sent(fetchMock)).toHaveLength(1);
  });

  it('should show the right amount after a lost answer and send nothing when Enter is pressed again', async () => {
    Object.assign(answers, { [TAKE_MONEY]: lost, [ATM]: atm('$80.00') });
    type('20');

    enter();

    await vi.waitFor(() => expect(message('Enter')).toBe('The server cannot be reached'));
    await vi.waitFor(() => expect(textIn('.display dl')).toContain('$80.00'));
    enter();
    expect(sent(fetchMock)).toHaveLength(1);
    expect(textIn('.opening')).toBe('');
  });

  it('should show what others take, and that it is out of order', async () => {
    expect(FakeEventSource.last.url).toMatch(/=atm-0001$/);
    answers[ATM] = atm('$60.00', '$40.40');
    FakeEventSource.last.tell('atm-0001');
    await vi.waitFor(() => expect(textIn('.display dl')).toBe('Money inside $60.00 Last charge with fee $40.40'));

    answers[ATM] = lost;
    FakeEventSource.last.tell('atm-0001');

    await vi.waitFor(() => expect(textIn('.display')).toContain('Out of order'));
    expect(document.body.textContent).not.toContain('$60.00');
  });
});
