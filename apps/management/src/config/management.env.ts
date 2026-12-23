import { atLeast, defineEnv, hostAndPort, milliseconds, port, positiveInteger } from '@vending-machines/config';
import { getNextMillis } from 'bullmq';
import { z } from 'zod';

const hasNextRun = (pattern: string): boolean => {
  try {
    return getNextMillis(Date.now(), { pattern }) !== undefined;
  } catch {
    return false;
  }
};

// BullMQ also accepts fewer than five fields, and then runs the job at other times than the pattern suggests
const cron = z
  .string()
  .refine(
    (pattern) => /^@|^\S+(\s+\S+){4,5}$/.test(pattern.trim()) && hasNextRun(pattern),
    'must be a cron pattern with 5 or 6 fields, or one like @hourly',
  );

export const managementEnv = defineEnv('vending_machines_management', {
  AMQP_MAX_QUEUE_LENGTH: positiveInteger.default(100_000),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: port.default(6_379),
  ATM_GRPC_URL: hostAndPort.default('localhost:40051'),
  SNACK_MACHINE_GRPC_URL: hostAndPort.default('localhost:40052'),
  GRPC_DEADLINE_MS: milliseconds.default(5_000),
  JOB_DRAIN_TIMEOUT_MS: milliseconds.default(10_000),
  PRUNE_HEAD_OFFICES_CRON: cron.default('0 * * * *'),
  PRUNE_INBOX_CRON: cron.default('0 3 * * *'),
  RETRY_CASH_MOVES_CRON: cron.default('* * * * *'),
}).check(atLeast('JOB_DRAIN_TIMEOUT_MS', ['GRPC_DEADLINE_MS'], 1_000));

export type ManagementEnv = z.output<typeof managementEnv>;
