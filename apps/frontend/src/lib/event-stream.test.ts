import { FakeEventSource } from '../test/support';
import { openEventStream } from './event-stream';

describe('openEventStream', () => {
  const changed = vi.fn<(id: string) => void>();
  let hidden = false;
  let close: () => void;

  const setHidden = (value: boolean) => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    FakeEventSource.all = [];
    hidden = false;
    close = openEventStream('atm-1,atm-2', changed);
  });

  afterEach(() => {
    close();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('should name every id when the stream opens, and then the ones that change', () => {
    expect(FakeEventSource.last.url).toBe('/api/event-streams?aggregateIds=atm-1,atm-2');
    expect(changed).not.toHaveBeenCalled();

    FakeEventSource.last.emit('open');
    FakeEventSource.last.tell('atm-2');

    expect(changed.mock.calls.map(([id]) => id)).toStrictEqual(['atm-1', 'atm-2', 'atm-2']);
  });

  it('should open the stream again 5 s after an error', () => {
    const [first] = FakeEventSource.all;

    first.emit('error');

    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(4_999);
    expect(FakeEventSource.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it.each<[string, () => void]>([
    ['opening', () => FakeEventSource.last.emit('open')],
    ['an event', () => FakeEventSource.last.tell('atm-1')],
    ['a ping', () => FakeEventSource.last.emit('ping')],
  ])('should open the stream again when nothing comes for 45 s after %s', (_description, comes) => {
    const [first] = FakeEventSource.all;
    vi.advanceTimersByTime(44_000);

    comes();

    vi.advanceTimersByTime(44_999);
    expect(first.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(first.closed).toBe(true);
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it('should have no stream while nobody sees the page', () => {
    const [first] = FakeEventSource.all;

    setHidden(true);

    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(1);
    setHidden(false);
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it('should stay closed', () => {
    const [first] = FakeEventSource.all;

    close();

    expect(first.closed).toBe(true);
    setHidden(false);
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(1);
  });
});
