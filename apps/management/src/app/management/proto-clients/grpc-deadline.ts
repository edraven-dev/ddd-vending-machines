import type { CallOptions } from '@grpc/grpc-js';
import type { ConfigService } from '@vending-machines/config';
import type { ManagementEnv } from '../../../config/management.env';

export const withDeadline = (config: ConfigService<ManagementEnv, true>): CallOptions => ({
  deadline: Date.now() + config.get('GRPC_DEADLINE_MS', { infer: true }),
});
