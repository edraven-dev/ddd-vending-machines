import { z } from 'zod';
import { amqpUrl, atLeast, hostAndPort, milliseconds, port, positiveInteger } from '../lib/rules';

const messagesOf = (schema: z.ZodType, value: unknown): string[] | undefined =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);

describe('number rules', () => {
  const rules = [
    {
      name: 'positiveInteger',
      rule: positiveInteger,
      values: ['1', '250', '100000', '9007199254740991'],
      tooLarge: '9007199254740992',
      message: 'must be a positive integer',
    },
    {
      name: 'port',
      rule: port,
      values: ['1', '3000', '65535'],
      tooLarge: '65536',
      message: 'must be a port from 1 to 65535',
    },
    {
      name: 'milliseconds',
      rule: milliseconds,
      values: ['1', '10000', '2147483647'],
      tooLarge: '2147483648',
      message: 'must be a number of milliseconds from 1 to 2147483647',
    },
  ];
  const notPlainDigits = ['', 'abc', '0', '-1', '+1', '1.5', '1e3', '01', ' 5', '5 ', '0x10', 'Infinity'];

  it.each(rules)('$name should turn $values into numbers', ({ rule, values }) => {
    expect(values.map((value) => rule.parse(value))).toStrictEqual(values.map(Number));
  });

  it.each(
    rules.flatMap(({ name, rule, tooLarge, message }) =>
      [...notPlainDigits, tooLarge].map((value) => ({ name, rule, value, message })),
    ),
  )('$name should refuse "$value"', ({ rule, value, message }) => {
    expect(messagesOf(rule, value)).toStrictEqual([message]);
  });
});

describe('hostAndPort', () => {
  it.each(['localhost:40051', '0.0.0.0:1', 'atm.default.svc.cluster.local:65535', '[::]:40051', '[fe80::1]:40051'])(
    'should accept %s',
    (value) => {
      expect(hostAndPort.parse(value)).toBe(value);
    },
  );

  it.each([
    '',
    'localhost',
    'localhost:',
    ':40051',
    'localhost:0',
    'localhost:040051',
    'localhost:65536',
    'localhost:grpc',
    'local host:40051',
    'localhost:40051 ',
    'localhost:40051/atm',
    'http://localhost:40051',
    '::1:40051',
    'localhost:40051:40052',
  ])('should refuse %j', (value) => {
    expect(messagesOf(hostAndPort, value)).toStrictEqual(['must be host:port']);
  });
});

describe('amqpUrl', () => {
  it.each(['amqp://broker', 'amqps://user:p%40ss@broker:5671/vhost', 'amqp://[::1]:5672'])(
    'should accept %s',
    (value) => {
      expect(amqpUrl.parse(value)).toBe(value);
    },
  );

  it.each([
    '',
    'broker',
    'broker:5672',
    'http://broker',
    'amqp://',
    'amqp:broker',
    'amqp:///vhost',
    'amqp://user:pa#ss@broker',
  ])('should refuse %j', (value) => {
    expect(messagesOf(amqpUrl, value)).toStrictEqual(['must be an amqp:// or amqps:// URL with a host']);
  });
});

describe('atLeast', () => {
  const limits = z
    .object({
      MODE: z.enum(['on', 'off']).default('on'),
      LOCK_MS: milliseconds.default(100),
      STATEMENT_MS: milliseconds.default(200),
      POOL_MS: milliseconds.default(300),
      DRAIN_MS: milliseconds.default(510),
    })
    .check(atLeast('STATEMENT_MS', ['LOCK_MS'], 1), atLeast('DRAIN_MS', ['STATEMENT_MS', 'POOL_MS'], 10));

  it.each([
    { relation: 'one limit', env: { LOCK_MS: '199' } },
    { relation: 'the sum of two limits', env: { DRAIN_MS: '510' } },
  ])('should accept exactly the minimum for $relation', ({ env }) => {
    expect(messagesOf(limits, env)).toBeUndefined();
  });

  it.each([
    { env: { LOCK_MS: '200' }, message: 'STATEMENT_MS must be at least 201 (LOCK_MS + 1)' },
    { env: { DRAIN_MS: '509' }, message: 'DRAIN_MS must be at least 510 (STATEMENT_MS + POOL_MS + 10)' },
    { env: { POOL_MS: '301' }, message: 'DRAIN_MS must be at least 511 (STATEMENT_MS + POOL_MS + 10)' },
  ])('should refuse $env and name the minimum', ({ env, message }) => {
    expect(messagesOf(limits, env)).toStrictEqual([message]);
  });

  it('should report every broken relation, also when they share a limit', () => {
    expect(messagesOf(limits, { LOCK_MS: '900', STATEMENT_MS: '800' })).toStrictEqual([
      'STATEMENT_MS must be at least 901 (LOCK_MS + 1)',
      'DRAIN_MS must be at least 1110 (STATEMENT_MS + POOL_MS + 10)',
    ]);
  });

  it('should still report a broken relation when another variable is invalid', () => {
    const { error } = limits.safeParse({ MODE: 'maybe', LOCK_MS: '200' });

    expect(error?.issues.map(({ path }) => path)).toStrictEqual([['MODE'], []]);
    expect(error?.issues[1].message).toBe('STATEMENT_MS must be at least 201 (LOCK_MS + 1)');
  });

  it.each(['5s', '2147483648'])('should leave out a relation whose own limit is invalid (%s)', (value) => {
    const { error } = limits.safeParse({ LOCK_MS: value, DRAIN_MS: '509' });

    expect(error?.issues.map(({ path }) => path)).toStrictEqual([['LOCK_MS'], []]);
    expect(error?.issues[1].message).toBe('DRAIN_MS must be at least 510 (STATEMENT_MS + POOL_MS + 10)');
  });
});
