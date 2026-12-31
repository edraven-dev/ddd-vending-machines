import { error } from '@sveltejs/kit';
import { flushSync, mount, unmount } from 'svelte';
import { Action } from './action.svelte';
import Message from './message.svelte';

describe('message', () => {
  let action: Action;
  let page: Record<string, unknown>;

  const status = () => {
    flushSync();
    return document.querySelector('[role=status]');
  };

  beforeEach(() => {
    action = new Action(() => []);
    page = mount(Message, { target: document.body, props: { action } });
  });

  afterEach(async () => {
    await unmount(page);
  });

  it.each([
    ['an answer', async () => 'Take your $20.00', 'Take your $20.00', false],
    ['an error in red', async () => error(400, 'Not enough money'), 'Not enough money', true],
  ])('should show %s', async (_description, work, text, red) => {
    await action.run('take money', work);

    expect(status()?.textContent.trim()).toBe(text);
    expect(status()?.classList.contains('text-red-400')).toBe(red);
  });

  it('should ask to wait, but not to a screen reader, which reads the answer out', async () => {
    await action.run('take money', async () => error(400, 'Not enough money'));

    void action.queue('take money', () => new Promise(() => undefined));

    expect(status()?.textContent.trim()).toBe('Please wait...');
    expect(status()?.querySelector('[aria-hidden=true]')?.textContent).toBe('Please wait...');
    expect(status()?.classList.contains('text-red-400')).toBe(false);
  });
});
