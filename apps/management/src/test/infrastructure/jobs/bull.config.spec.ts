import { Logger } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { type ManagementEnv, managementEnv } from '../../../config/management.env';
import { BullConfig } from '../../../infrastructure/jobs/bull.config';

describe('BullConfig', () => {
  it.each([
    { nodeEnv: 'production', db: 0 },
    { nodeEnv: 'test', db: 1 },
  ])('should keep the jobs in database $db when NODE_ENV is $nodeEnv', ({ nodeEnv, db }) => {
    const config = new ConfigService<ManagementEnv, true>(managementEnv.parse({ NODE_ENV: nodeEnv }));

    expect(new BullConfig(config, new Logger()).createSharedConfiguration()).toStrictEqual({
      connection: { host: 'localhost', port: 6_379, db, socketTimeout: 15_000 },
    });
  });
});
