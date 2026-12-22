import type { Id } from '@vending-machines/shared';
import { randomUUIDv7 } from 'node:crypto';
import { z } from 'zod';
import type { AggregateType } from './aggregate-type';
import type { EventType } from './event-type';
import { schemaVersionSchema } from './payload-schemas';
import type { Upcasters } from './upcaster';

export interface IDomainEvent<T extends Record<string, unknown>> {
  eventId: string;
  eventType: EventType;
  schemaVersion: number;
  timestamp: Date;
  aggregateId: string;
  aggregateType: AggregateType;
  payload: T;
}

export abstract class DomainEvent<T extends Record<string, unknown>> implements IDomainEvent<T> {
  static readonly eventType: EventType;
  static readonly schemaVersion: number;
  static readonly payloadSchema: z.ZodType<Record<string, unknown>>;
  static readonly upcasters?: Upcasters;

  public readonly eventId: string = randomUUIDv7();
  public readonly eventType: EventType;
  public readonly schemaVersion: number;
  public readonly timestamp: Date = new Date();
  public readonly aggregateId: string;
  public readonly aggregateType: AggregateType;
  public readonly payload: T;

  constructor({ aggregateId, aggregateType, payload }: { aggregateId: Id; aggregateType: AggregateType; payload: T }) {
    const { eventType, schemaVersion, payloadSchema, name } = new.target;
    if (eventType === undefined || schemaVersion === undefined || payloadSchema === undefined) {
      throw new Error(`${name} must declare a static eventType, schemaVersion and payloadSchema`);
    }
    const version = schemaVersionSchema.safeParse(schemaVersion);
    if (!version.success) {
      throw new Error(`${name} has an invalid schemaVersion: ${z.prettifyError(version.error)}`);
    }
    const result = payloadSchema.safeParse(payload);
    if (!result.success) {
      throw new Error(`${name} has an invalid payload: ${z.prettifyError(result.error)}`);
    }
    this.eventType = eventType;
    this.schemaVersion = schemaVersion;
    this.aggregateId = aggregateId.value;
    this.aggregateType = aggregateType;
    this.payload = payload;
  }
}
