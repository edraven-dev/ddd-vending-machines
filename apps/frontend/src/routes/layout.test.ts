import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { page } from '../test/app-state.svelte';
import { textIn } from '../test/support';
import Layout from './+layout.svelte';

vi.mock('$app/state', () => import('../test/app-state.svelte'));

describe('layout', () => {
  const setup = vi.fn<() => void>();
  let layout: Record<string, unknown>;

  const goTo = (path: string) => {
    page.url = new URL(path, 'http://localhost');
    flushSync();
  };

  beforeEach(() => {
    goTo('/');
    const children = createRawSnippet(() => ({ render: () => '<p>Page</p>', setup }));
    layout = mount(Layout, { target: document.body, props: { children } });
    setup.mockClear();
  });

  afterEach(async () => {
    await unmount(layout);
  });

  it('should link to the head office on every other page', () => {
    expect(textIn('a')).toBeUndefined();

    goTo('/atm/atm-0001');

    expect(textIn('a[href="/"]')).toContain('Head office');
  });

  it('should start a new page when only the id in the address changes', () => {
    goTo('/atm/atm-0001');
    goTo('/atm/atm-0002');

    expect(setup).toHaveBeenCalledTimes(2);
  });
});
