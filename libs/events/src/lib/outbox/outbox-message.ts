import { EJSON } from 'bson';
import type { PublishProperties } from '../amqp/amqp-publisher';
import { DomainEvent } from '../domain-event';
import type { OutboxEntity } from './outbox.entity';

export type OutboxRecord = Pick<OutboxEntity, 'eventId' | 'eventType' | 'occurredAt' | 'content'>;

export interface OutboxMessage {
  readonly routingKey: string;
  readonly content: Buffer;
  readonly properties: PublishProperties;
}

const nameOf = (value: unknown): string =>
  typeof value === 'object' && value !== null ? value.constructor.name : typeof value;

export const toOutboxRecord = (event: unknown): OutboxRecord => {
  if (!(event instanceof DomainEvent)) {
    throw new Error(`${nameOf(event)} is not a domain event`);
  }
  return {
    eventId: event.eventId,
    eventType: event.eventType,
    occurredAt: event.timestamp,
    content: EJSON.stringify(event),
  };
};

export const toOutboxMessage = ({ eventId, eventType, occurredAt, content }: OutboxRecord): OutboxMessage => ({
  routingKey: `event.${eventType}`,
  content: Buffer.from(content),
  properties: { messageId: eventId, type: eventType, timestamp: Math.floor(occurredAt.getTime() / 1_000) },
});
