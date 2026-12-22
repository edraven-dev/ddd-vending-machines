import { positiveIntegerFromEnv } from '../lib/env/positive-integer-from-env';

describe('positiveIntegerFromEnv', () => {
  const name = 'TEST_POSITIVE_INTEGER';

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('should return the fallback when the variable is not set', () => {
    vi.stubEnv(name, undefined);

    expect(positiveIntegerFromEnv(name, 5_000)).toBe(5_000);
  });

  it('should return the fallback when the variable is empty', () => {
    vi.stubEnv(name, '');

    expect(positiveIntegerFromEnv(name, 5_000)).toBe(5_000);
  });

  it.each([
    ['1', 1],
    ['250', 250],
    ['100000', 100_000],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('should read %s as %d', (value, expected) => {
    vi.stubEnv(name, value);

    expect(positiveIntegerFromEnv(name, 5_000)).toBe(expected);
  });

  it.each(['abc', '0', '-1', '1.5', '1e3', '01', ' 5', '5 ', '0x10', '9007199254740992'])(
    'should refuse %j and name the variable',
    (value) => {
      vi.stubEnv(name, value);

      expect(() => positiveIntegerFromEnv(name, 5_000)).toThrow(
        `TEST_POSITIVE_INTEGER must be a positive integer, got "${value}"`,
      );
    },
  );
});
