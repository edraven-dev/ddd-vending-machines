import type { IEvent } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import { randomUUIDv7 } from 'node:crypto';
import { z } from 'zod';
import type { AggregateType } from './aggregate-type';
import type { EventType } from './event-type';

export interface IDomainEvent<T extends Record<string, unknown>> extends IEvent {
  eventId: string;
  eventType: EventType;
  timestamp: Date;
  aggregateId: string;
  aggregateType: AggregateType;
  payload: T;
}

export abstract class DomainEvent<T extends Record<string, unknown>> implements IDomainEvent<T> {
  static readonly eventType: EventType;
  static readonly payloadSchema: z.ZodType<Record<string, unknown>>;

  public readonly eventId: string = randomUUIDv7();
  public readonly eventType: EventType;
  public readonly timestamp: Date = new Date();
  public readonly aggregateId: string;
  public readonly aggregateType: AggregateType;
  public readonly payload: T;

  constructor({ aggregateId, aggregateType, payload }: { aggregateId: Id; aggregateType: AggregateType; payload: T }) {
    const { eventType, payloadSchema, name } = new.target;
    if (eventType === undefined || payloadSchema === undefined) {
      throw new Error(`${name} must declare a static eventType and payloadSchema`);
    }
    const result = payloadSchema.safeParse(payload);
    if (!result.success) {
      throw new Error(`${name} has an invalid payload: ${z.prettifyError(result.error)}`);
    }
    this.eventType = eventType;
    this.aggregateId = aggregateId.value;
    this.aggregateType = aggregateType;
    this.payload = payload;
  }
}
