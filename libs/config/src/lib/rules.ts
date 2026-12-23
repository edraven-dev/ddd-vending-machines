import { z } from 'zod';

// z.coerce.number() would also accept "1e3", "0x10" and " 5"
const integer = (max: number, message: string) =>
  z
    .string()
    .regex(/^[1-9]\d*$/, message)
    .transform(Number)
    .refine((value) => value <= max, message);

export const positiveInteger = integer(Number.MAX_SAFE_INTEGER, 'must be a positive integer');

export const port = integer(65_535, 'must be a port from 1 to 65535');

// Node fires a longer timer at once
export const milliseconds = integer(2_147_483_647, 'must be a number of milliseconds from 1 to 2147483647');

export const hostAndPort = z.string().refine((value) => {
  const [, digits] = /^(?:\[[\da-f:.]+\]|[^\s:/[\]]+):([1-9]\d*)$/i.exec(value) ?? [];
  return Number(digits) <= 65_535;
}, 'must be host:port');

export const amqpUrl = z.string().refine((value) => {
  const url = URL.parse(value);
  return url !== null && /^amqps?:$/.test(url.protocol) && url.hostname !== '';
}, 'must be an amqp:// or amqps:// URL with a host');

/** Requires a limit to be at least the sum of other limits plus a margin. */
export const atLeast = <K extends string>(limit: K, parts: K[], marginMs: number) =>
  z.superRefine<Record<K, number>>(
    (env, ctx) => {
      const minimum = parts.reduce((sum, name) => sum + env[name], marginMs);
      if (env[limit] < minimum) {
        ctx.addIssue(`${limit} must be at least ${minimum} (${[...parts, marginMs].join(' + ')})`);
      }
    },
    // Skipped only for an invalid limit. A broken relation has no path, so it doesn't hide the next one.
    { when: ({ issues }) => !issues.some(({ path }) => [limit, ...parts].some((name) => name === path?.[0])) },
  );
