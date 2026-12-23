import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { closeWithin } from '../lib/shutdown/close-within';

describe('closeWithin', () => {
  const logger = new Logger('Test');
  let warn: MockInstance<typeof Logger.warn>;

  beforeEach(() => {
    vi.useFakeTimers();
    warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    { state: 'has closed', closing: Promise.resolve() },
    { state: 'was never opened', closing: undefined },
  ])('should resolve at once, without a warning, when the target $state', async ({ closing }) => {
    await expect(closeWithin(1_000, closing, 'target', logger)).resolves.toBeUndefined();

    expect(vi.getTimerCount()).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('should warn and resolve at the limit when the target is still closing', async () => {
    let resolved = false;

    const closing = closeWithin(1_000, new Promise(() => undefined), 'target', logger).then(() => {
      resolved = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(resolved).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(resolved).toBe(true);
    await closing;
    expect(warn.mock.calls).toStrictEqual([
      ['The target did not close within 1000 ms; shutting down without it', 'Test'],
    ]);
  });

  it('should reject when closing fails within the limit', async () => {
    await expect(closeWithin(1_000, Promise.reject(new Error('refused')), 'target', logger)).rejects.toThrow('refused');

    expect(vi.getTimerCount()).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('should ignore a failure after the limit', async () => {
    const failing = new Promise((_resolve, reject) => setTimeout(() => reject(new Error('refused')), 1_001));
    const closing = closeWithin(1_000, failing, 'target', logger);

    await vi.advanceTimersByTimeAsync(1_001);

    await expect(closing).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });
});
