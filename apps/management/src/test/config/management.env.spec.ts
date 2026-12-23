import { managementEnv } from '../../config/management.env';

describe('managementEnv', () => {
  const problemsOf = (variables: Record<string, string>): string[] | undefined =>
    managementEnv.safeParse(variables).error?.issues.map(({ path, message }) => [...path, message].join(': '));

  describe.each([
    { variable: 'PRUNE_HEAD_OFFICES_CRON', defaultPattern: '0 * * * *' },
    { variable: 'PRUNE_INBOX_CRON', defaultPattern: '0 3 * * *' },
    { variable: 'RETRY_CASH_MOVES_CRON', defaultPattern: '* * * * *' },
  ])('$variable', ({ variable, defaultPattern }) => {
    it.each([{}, { [variable]: '' }])(`should be ${defaultPattern} by default (%j)`, (variables) => {
      expect(managementEnv.parse(variables)).toHaveProperty(variable, defaultPattern);
    });

    it.each(['*/5 1 2 * *', '*/30 * * * * *', '0 3 * * MON-FRI', '@hourly', ' 0  3 * * * '])(
      'should accept %j',
      (pattern) => {
        expect(managementEnv.parse({ [variable]: pattern })).toHaveProperty(variable, pattern);
      },
    );

    it.each(['3', '* * * *', '* * * * * * *', '60 * * * *', '0 0 31 2 *', '@sometimes', 'every hour'])(
      'should refuse %j',
      (pattern) => {
        expect(problemsOf({ [variable]: pattern })).toStrictEqual([
          `${variable}: must be a cron pattern with 5 or 6 fields, or one like @hourly`,
        ]);
      },
    );
  });

  it.each<{ accepted: Record<string, string>; refused: Record<string, string>; minimum: number }>([
    { accepted: { JOB_DRAIN_TIMEOUT_MS: '6000' }, refused: { JOB_DRAIN_TIMEOUT_MS: '5999' }, minimum: 6_000 },
    { accepted: { GRPC_DEADLINE_MS: '9000' }, refused: { GRPC_DEADLINE_MS: '9001' }, minimum: 10_001 },
  ])('should accept $accepted but not $refused beside the default limits', ({ accepted, refused, minimum }) => {
    expect(problemsOf(accepted)).toBeUndefined();
    expect(problemsOf(refused)).toStrictEqual([
      `JOB_DRAIN_TIMEOUT_MS must be at least ${minimum} (GRPC_DEADLINE_MS + 1000)`,
    ]);
  });
});
