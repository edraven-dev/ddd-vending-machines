import { flushSync, mount, unmount } from 'svelte';
import { textIn } from '../test/support';
import ErrorPage from './+error.svelte';

const invalidateAll = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock('$app/navigation', () => ({ invalidateAll }));

describe('error page', () => {
  let page: Record<string, unknown>;

  const show = (status: number, message: string) => {
    page = mount(ErrorPage, { target: document.body, props: { error: { status, message } } });
    flushSync();
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await unmount(page);
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('should say why the page is out of order', () => {
    show(404, 'Atm with id atm-0001 not found');

    expect(textIn('.machine')).toBe('Out of order Atm with id atm-0001 not found');
    vi.advanceTimersByTime(60_000);
    expect(invalidateAll).not.toHaveBeenCalled();
  });

  it('should load the page again after 5 s when the server has a problem', () => {
    show(503, 'The server cannot be reached');

    vi.advanceTimersByTime(4_999);
    expect(invalidateAll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidateAll).toHaveBeenCalledOnce();
  });
});
