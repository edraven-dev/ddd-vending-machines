import { Inject, Injectable, Logger, OnApplicationBootstrap, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { IEvent, IEventHandler } from '@nestjs/cqrs';
import { z } from 'zod';
import type { Subscription } from './amqp/amqp-consumer';
import { AMQP_OPTIONS, type AmqpOptions } from './amqp/amqp.options';
import { AmqpService } from './amqp/amqp.service';
import { DomainEvent } from './domain-event';
import { parseEventEnvelope } from './event-envelope';
import type { EventType } from './event-type';
import { InvalidEventError } from './invalid-event.error';
import { ExplorerService } from './services/explorer.service';

type DomainEventClass = Type<DomainEvent<Record<string, unknown>>> & {
  readonly eventType: EventType;
  readonly payloadSchema: z.ZodType<Record<string, unknown>>;
};

const decodeEvent = (eventClass: DomainEventClass, content: Buffer): DomainEvent<Record<string, unknown>> => {
  const envelope = parseEventEnvelope(content);
  if (envelope.eventType !== eventClass.eventType) {
    throw new InvalidEventError(`Expected a ${eventClass.eventType} event, got ${envelope.eventType}`);
  }
  const payload = eventClass.payloadSchema.safeParse(envelope.payload);
  if (!payload.success) {
    throw new InvalidEventError(`${envelope.eventType} has an invalid payload: ${z.prettifyError(payload.error)}`);
  }
  return Object.create(eventClass.prototype, Object.getOwnPropertyDescriptors({ ...envelope, payload: payload.data }));
};

type EventHandlerClass = Type<IEventHandler> & { readonly subscriptionName?: unknown };

const isDomainEventClass = (eventClass: Type<IEvent>): eventClass is DomainEventClass =>
  eventClass.prototype instanceof DomainEvent;

const subscriptionNameOf = (handlerClass: EventHandlerClass): string => {
  const { subscriptionName } = handlerClass;
  if (typeof subscriptionName !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(subscriptionName)) {
    throw new Error(
      `${handlerClass.name} must declare a static kebab-case subscriptionName, got ${JSON.stringify(subscriptionName)}`,
    );
  }
  return subscriptionName;
};

@Injectable()
export class EventSubscriber implements OnApplicationBootstrap {
  constructor(
    @Inject(AMQP_OPTIONS) private readonly options: AmqpOptions,
    private readonly amqpService: AmqpService,
    private readonly explorerService: ExplorerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const { appName } = this.options;
    const subscriptions: Subscription[] = [];
    const handlerByQueue = new Map<string, EventHandlerClass>();
    for (const [eventClass, handlerClass] of this.explorerService.exploreEvents()) {
      if (!isDomainEventClass(eventClass)) {
        throw new Error(`${eventClass.name} is not a domain event`);
      }
      const { eventType } = eventClass;
      const subscriptionName = subscriptionNameOf(handlerClass);
      const queue = `q.${appName}.${eventType}.${subscriptionName}`;
      const otherHandlerClass = handlerByQueue.get(queue);
      if (otherHandlerClass) {
        throw new Error(
          `${appName} has more than one handler for ${eventType} with subscriptionName "${subscriptionName}" (${otherHandlerClass.name}, ${handlerClass.name})`,
        );
      }
      handlerByQueue.set(queue, handlerClass);
      subscriptions.push(this.subscriptionOf(eventClass, handlerClass, queue));
    }
    for (const subscription of subscriptions) {
      await this.amqpService.subscribe(subscription);
    }
    if (subscriptions.length > 0) {
      Logger.log(`Subscribed to ${subscriptions.map(({ queue }) => queue).join(', ')}`, EventSubscriber.name);
    }
  }

  private subscriptionOf(eventClass: DomainEventClass, handlerClass: EventHandlerClass, queue: string): Subscription {
    const { eventType } = eventClass;
    return {
      queue,
      routingKey: `event.${eventType}`,
      handler: async (content) => {
        const event = decodeEvent(eventClass, content);
        await this.moduleRef.get(handlerClass, { strict: false }).handle(event);
      },
    };
  }
}
