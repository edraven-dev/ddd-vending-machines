import { error } from '@sveltejs/kit';
import { Action } from './action.svelte';
import { Resource } from './resource.svelte';

describe('Action', () => {
  const get = vi.fn<() => Promise<string>>();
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

    const running = action.run(() => first.promise);
    vi.advanceTimersByTime(1_000);
    await action.run(second);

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
      await action.run(work);
    }

    expect(work).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(400);
    await action.run(work);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it.each(['run', 'queue'] as const)('should %s work after what was queued, also after an error', async (press) => {
    const first = Promise.withResolvers<string>();
    const second = vi.fn<() => Promise<string>>().mockResolvedValue('¢10 inserted');

    void action.queue(() => first.promise);
    const last = action[press](second);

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
    await action.run(async () => work());

    expect(action).toMatchObject({ busy: false, failed: true, message });
    await vi.waitFor(() => expect(atm.current).toBe('new'));
  });

  it('should answer with a text that may change later', async () => {
    const slow = Promise.withResolvers<string>();
    get.mockReturnValue(slow.promise);

    await action.run(async () => () => (atm.current === 'new' ? '' : 'The cash is on its way'));

    expect(action.message).toBe('The cash is on its way');
    slow.resolve('new');
    await vi.waitFor(() => expect(action.message).toBe(''));
  });

  it('should answer without waiting for what may have changed', async () => {
    get.mockReturnValue(new Promise(() => undefined));

    await action.run(async () => 'Take your $20.00');

    expect(action).toMatchObject({ busy: false, message: 'Take your $20.00' });
  });
});
