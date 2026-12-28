import type { EventEnvelope } from '@vending-machines/events';

export interface EventStoreRepository {
  save(event: EventEnvelope): void | Promise<void>;
}

export const EventStoreRepository = Symbol('EventStoreRepository');
