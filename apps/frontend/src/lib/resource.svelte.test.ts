import { error } from '@sveltejs/kit';
import { flushSync } from 'svelte';
import { FakeEventSource } from '../test/support';
import type { Fetch } from './api';
import { keepUpToDate, Resource, resourcesOf } from './resource.svelte';

type Get = (fetch: Fetch, id: string) => Promise<string>;

describe('Resource', () => {
  it('should show what the server answers', async () => {
    const get = vi.fn<Get>().mockResolvedValue('new');
    const resource = new Resource('atm-1', get, 'old');

    await resource.refresh();

    expect(resource).toMatchObject({ current: 'new', error: undefined });
    expect(get.mock.calls).toStrictEqual([[fetch, 'atm-1']]);
  });

  it('should ignore an answer that comes after the one to a later request', async () => {
    const slow = Promise.withResolvers<string>();
    const get = vi.fn<Get>().mockReturnValueOnce(slow.promise).mockResolvedValueOnce('newest');
    const resource = new Resource('atm-1', get, 'old');

    const first = resource.refresh();
    await resource.refresh();
    slow.resolve('new');
    await first;

    expect(resource.current).toBe('newest');
  });

  it('should show an answer although a later request is still running', async () => {
    const slow = Promise.withResolvers<string>();
    const get = vi.fn<Get>().mockResolvedValueOnce('new').mockReturnValueOnce(slow.promise);
    const resource = new Resource('atm-1', get, 'old');

    await Promise.race([resource.refresh(), resource.refresh()]);

    expect(resource.current).toBe('new');
  });

  it('should keep the error until the server answers again', async () => {
    const failure = new Error('Service Unavailable');
    const get = vi.fn<Get>().mockRejectedValueOnce(failure).mockResolvedValueOnce('new');
    const resource = new Resource('atm-1', get, 'old');

    await resource.refresh();
    expect(resource).toMatchObject({ current: 'old', error: failure });

    await resource.refresh();
    expect(resource).toMatchObject({ current: 'new', error: undefined });
  });
});

describe('resourcesOf', () => {
  it('should load the resource of an id once and give it again the next time', async () => {
    const get = vi.fn<Get>().mockResolvedValue('new');
    const traced = vi.fn<Fetch>();
    const resourceOf = resourcesOf(get);

    const resource = resourceOf('atm-1', traced);

    expect(resource.current).toBeUndefined();
    await vi.waitFor(() => expect(resource.current).toBe('new'));
    expect(resourceOf('atm-1')).toBe(resource);
    expect(resourceOf('atm-2')).not.toBe(resource);
    expect(get.mock.calls).toStrictEqual([
      [traced, 'atm-1'],
      [fetch, 'atm-2'],
    ]);
  });
});

describe('keepUpToDate', () => {
  const get = vi.fn<Get>();
  const reload = vi.fn<() => void>();
  let first: Resource<string>;
  let second: Resource<string>;
  let others = $state.raw<Resource<string>[]>([]);
  let leave: () => void;

  const loaded = () => get.mock.calls.map(([, id]) => id);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('location', { reload });
    FakeEventSource.all = [];
    get.mockResolvedValue('new');
    first = new Resource('atm-1', get, 'old');
    second = new Resource('atm-2', get, 'old');
    others = [second];
    leave = $effect.root(() => keepUpToDate(first, () => others));
    flushSync();
  });

  afterEach(() => {
    leave();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('should load everything when the stream opens, and then what an event names', () => {
    expect(loaded()).toStrictEqual([]);

    FakeEventSource.last.emit('open');
    FakeEventSource.last.tell('atm-2');
    FakeEventSource.last.tell('atm-9');

    expect(loaded()).toStrictEqual(['atm-1', 'atm-2', 'atm-2']);
  });

  it('should open another stream only when other machines are shown', () => {
    others = [second];
    flushSync();
    expect(FakeEventSource.all).toHaveLength(1);

    others = [second, new Resource('atm-3', get, 'old')];
    flushSync();

    expect(FakeEventSource.all.map(({ url, closed }) => [url, closed])).toStrictEqual([
      ['/api/event-streams?aggregateIds=atm-1,atm-2', true],
      ['/api/event-streams?aggregateIds=atm-1,atm-2,atm-3', false],
    ]);
  });

  it('should try again every 5 s what could not be loaded, but not a machine that is gone', async () => {
    get.mockImplementation(async (_fetch, id) => error(id === 'atm-1' ? 503 : 404, 'failed'));
    await Promise.all([first.refresh(), second.refresh()]);
    get.mockClear();

    await vi.advanceTimersByTimeAsync(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    get.mockResolvedValue('new');
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(loaded()).toStrictEqual(['atm-1', 'atm-1', 'atm-1']);
    expect(first).toMatchObject({ current: 'new', error: undefined });
    expect(reload).not.toHaveBeenCalled();
  });

  it('should try again although other answers keep coming', async () => {
    get.mockRejectedValueOnce(new Error('Service Unavailable'));
    await second.refresh();

    for (let seconds = 0; seconds < 6; seconds += 2) {
      others = [second];
      flushSync();
      await vi.advanceTimersByTimeAsync(2_000);
    }

    expect(second).toMatchObject({ current: 'new', error: undefined });
  });

  it.each([
    ['open the page again when what it is about was deleted', () => first, 1],
    ['stay open when another machine was deleted', () => second, 0],
  ])('should %s', async (_description, deleted, times) => {
    get.mockImplementation(async () => error(404, 'not found'));

    await deleted().refresh();
    flushSync();

    expect(reload).toHaveBeenCalledTimes(times);
  });

  it('should load nothing more once the page is left', async () => {
    get.mockRejectedValue(new Error('Service Unavailable'));
    await first.refresh();
    get.mockClear();

    leave();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeEventSource.last.closed).toBe(true);
    expect(loaded()).toStrictEqual([]);
  });
});
