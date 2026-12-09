import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import type { Subscription } from '../../../lib/amqp/amqp-consumer';
import { type AmqpModuleOptions, type AmqpRetryOptions, resolveAmqpOptions } from '../../../lib/amqp/amqp.options';
import { AmqpService } from '../../../lib/amqp/amqp.service';
import { toOutboxMessage, toOutboxRecord } from '../../../lib/outbox/outbox-message';

export type ServiceOverrides = Partial<Omit<AmqpModuleOptions, 'retry'>> & { retry?: Partial<AmqpRetryOptions> };

export const fastModuleOptions = (url: string, { retry, ...overrides }: ServiceOverrides = {}): AmqpModuleOptions => ({
  appName: 'int-test',
  url,
  prefetch: 10,
  publishTimeoutMs: 2_000,
  startupTimeoutMs: 2_000,
  shutdownTimeoutMs: 2_000,
  connectTimeoutMs: 1_000,
  heartbeatIntervalInSeconds: 1,
  reconnectTimeInSeconds: 1,
  ...overrides,
  retry: { deliveryLimit: 2, minDelayMs: 100, maxDelayMs: 300, ...retry },
});

export const startService = (url: string, overrides: ServiceOverrides = {}): AmqpService => {
  const service = new AmqpService(resolveAmqpOptions(fastModuleOptions(url, overrides)));
  service.onModuleInit();
  return service;
};

export const stopService = async (service: AmqpService): Promise<void> => {
  await service.beforeApplicationShutdown();
  await service.onApplicationShutdown();
};

export const publishEvent = async (service: AmqpService, event: object): Promise<void> => {
  const { routingKey, content, properties } = toOutboxMessage(toOutboxRecord(event));
  await service.publish(routingKey, content, properties);
};

export const subscriptionTo = (queue: string, handler: Subscription['handler']): Subscription => ({
  queue,
  routingKey: `event.${queue}`,
  handler,
});

export interface Logs {
  log: MockInstance<typeof Logger.log>;
  warn: MockInstance<typeof Logger.warn>;
  error: MockInstance<typeof Logger.error>;
}

export const muteLogs = (): Logs => ({
  log: vi.spyOn(Logger, 'log').mockImplementation(() => undefined),
  warn: vi.spyOn(Logger, 'warn').mockImplementation(() => undefined),
  error: vi.spyOn(Logger, 'error').mockImplementation(() => undefined),
});

export const loggedWith = (spy: MockInstance, text: string): boolean =>
  spy.mock.calls.some((call) => call.some((argument) => typeof argument === 'string' && argument.includes(text)));

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
