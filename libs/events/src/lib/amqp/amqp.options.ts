export interface AmqpRetryOptions {
  deliveryLimit: number;
  minDelayMs: number;
  maxDelayMs: number;
}

export interface AmqpOptions {
  appName: string;
  url: string;
  prefetch: number;
  publishTimeoutMs: number;
  retry: AmqpRetryOptions;
  maxQueueLength: number;
  startupTimeoutMs: number;
  shutdownTimeoutMs: number;
  connectTimeoutMs: number;
  heartbeatIntervalInSeconds: number;
  reconnectTimeInSeconds: number;
}

export type AmqpModuleOptions = Pick<AmqpOptions, 'appName' | 'url'> &
  Partial<Omit<AmqpOptions, 'appName' | 'url' | 'retry'>> & { retry?: Partial<AmqpRetryOptions> };

export const AMQP_OPTIONS = Symbol('AMQP_OPTIONS');

const defaults: Omit<AmqpOptions, 'appName' | 'url'> = {
  prefetch: 10,
  publishTimeoutMs: 10_000,
  retry: { deliveryLimit: 15, minDelayMs: 2_000, maxDelayMs: 60_000 },
  maxQueueLength: 100_000,
  startupTimeoutMs: 10_000,
  shutdownTimeoutMs: 10_000,
  connectTimeoutMs: 5_000,
  heartbeatIntervalInSeconds: 5,
  reconnectTimeInSeconds: 5,
};

export const resolveAmqpOptions = ({ retry, ...options }: AmqpModuleOptions): AmqpOptions => ({
  ...defaults,
  ...options,
  retry: { ...defaults.retry, ...retry },
});
