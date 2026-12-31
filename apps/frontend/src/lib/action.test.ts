import { SpanStatusCode } from '@opentelemetry/api';
import { error } from '@sveltejs/kit';
import { recordSpans, serve, traceNames } from '../test/support';
import { Action } from './action.svelte';
import type { Fetch } from './api';
import { Resource } from './resource.svelte';

describe('Action', () => {
  const get = vi.fn<(fetch: Fetch) => Promise<string>>();
  let atm: Resource<string>;
  let action: Action;

  beforeEach(() => {
    get.mockResolvedValue('new');
    atm = new Resource('atm-1', get, 'old');
    action = new Action(() => [atm]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('should be busy until the work is done, ignore other work until then and load what may have changed', async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<string>();
    const second = vi.fn<() => Promise<string>>();

    const running = action.run('unload cash', () => first.promise);
    vi.advanceTimersByTime(1_000);
    await action.run('unload cash', second);

    expect(action.busy).toBe(true);
    expect(second).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    first.resolve('$5.00 unloaded');
    await running;
    expect(action).toMatchObject({ busy: false, failed: false, message: '$5.00 unloaded' });
    await vi.waitFor(() => expect(atm.current).toBe('new'));
  });

  it('should count a double click and a key that is held down as one press', async () => {
    vi.useFakeTimers();
    const work = vi.fn<() => Promise<string>>().mockResolvedValue('Added ATM 0001');

    for (const pause of [0, 150, 390, 390]) {
      vi.advanceTimersByTime(pause);
      await action.run('add ATM', work);
    }

    expect(work).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(400);
    await action.run('add ATM', work);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it.each(['run', 'queue'] as const)('should %s work after what was queued, also after an error', async (press) => {
    const first = Promise.withResolvers<string>();
    const second = vi.fn<() => Promise<string>>().mockResolvedValue('¢10 inserted');

    void action.queue('insert money', () => first.promise);
    const last = action[press]('insert money', second);

    await Promise.resolve();
    expect(second).not.toHaveBeenCalled();
    first.reject(new Error('lost'));
    await last;
    expect(action).toMatchObject({ busy: false, failed: false, message: '¢10 inserted' });
  });

  it.each([
    ['the message of a refused request', () => error(400, 'Not enough money'), 'Not enough money'],
    ['any other error', () => Promise.reject(new TypeError('x is undefined')), 'TypeError: x is undefined'],
  ])('should keep %s and load what may have changed', async (_description, work, message) => {
    await action.run('take money', async () => work());

    expect(action).toMatchObject({ busy: false, failed: true, message });
    await vi.waitFor(() => expect(atm.current).toBe('new'));
  });

  it('should answer with a text that may change later', async () => {
    const slow = Promise.withResolvers<string>();
    get.mockReturnValue(slow.promise);

    await action.run('load cash', async () => () => (atm.current === 'new' ? '' : 'The cash is on its way'));

    expect(action.message).toBe('The cash is on its way');
    slow.resolve('new');
    await vi.waitFor(() => expect(action.message).toBe(''));
  });

  it('should answer without waiting for what may have changed', async () => {
    get.mockReturnValue(new Promise(() => undefined));

    await action.run('take money', async () => 'Take your $20.00');

    expect(action).toMatchObject({ busy: false, message: 'Take your $20.00' });
  });

  describe('with traces', () => {
    const request = async (fetch: Fetch) => {
      await fetch('/api/atm/atm-1/take-money', { method: 'POST' });
      return 'Take your $20.00';
    };

    beforeEach(() => {
      vi.stubGlobal('fetch', serve({ 'POST /api/atm/atm-1/take-money': null, 'GET /api/atm/atm-1': 'new' }));
      get.mockImplementation(async (fetch) => (await fetch('/api/atm/atm-1', {})).json());
    });

    afterEach(() => vi.unstubAllGlobals());

    it('should trace a press with its request and what it loads again', async () => {
      const spans = recordSpans();

      await action.run('take money', request);
      await vi.waitFor(() => expect(atm.current).toBe('new'));

      expect(spans.map(({ name }) => name).sort()).toStrictEqual(['GET', 'POST', 'take money']);
      expect(new Set(spans.map((span) => span.spanContext().traceId)).size).toBe(1);
    });

    it('should fail the trace of a press when the display shows an error', async () => {
      const spans = recordSpans();

      await action.run('take money', async () => error(400, 'Not enough money'));

      expect(spans.find(({ name }) => name === 'take money')?.status).toStrictEqual({ code: SpanStatusCode.ERROR });
    });

    it('should start the trace of a press that waits at the click, and none for a press that it ignores', async () => {
      vi.useFakeTimers();
      const spans = recordSpans();
      const first = Promise.withResolvers<string>();

      void action.queue('insert money', () => first.promise);
      vi.advanceTimersByTime(1_000);
      const bought = action.run('buy snack', request);
      await action.run('buy snack', request);
      vi.advanceTimersByTime(3_000);
      first.resolve('¢10 inserted');
      await bought;

      expect(traceNames(spans)).toStrictEqual(['insert money', 'buy snack']);
      expect(spans.find(({ name }) => name === 'buy snack')?.duration).toStrictEqual([3, 0]);
    });
  });
});
