export interface OutboxRelayOptions {
  pollIntervalMs: number;
  batchSize: number;
  maxRetryDelayMs: number;
  shutdownTimeoutMs: number;
}

export type OutboxRelayModuleOptions = Partial<OutboxRelayOptions>;

export const OUTBOX_RELAY_OPTIONS = Symbol('OUTBOX_RELAY_OPTIONS');

const defaults: OutboxRelayOptions = {
  pollIntervalMs: 1_000,
  batchSize: 100,
  maxRetryDelayMs: 30_000,
  shutdownTimeoutMs: 10_000,
};

export const resolveOutboxRelayOptions = (options: OutboxRelayModuleOptions = {}): OutboxRelayOptions => ({
  ...defaults,
  ...options,
});
