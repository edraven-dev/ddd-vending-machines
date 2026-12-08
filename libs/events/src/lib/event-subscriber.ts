import { Inject, Injectable, Logger, OnApplicationBootstrap, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { IEvent, IEventHandler } from '@nestjs/cqrs';
import { EJSON } from 'bson';
import type { Subscription } from './amqp/amqp-consumer';
import { AMQP_OPTIONS, type AmqpOptions } from './amqp/amqp.options';
import { AmqpService } from './amqp/amqp.service';
import { DomainEvent } from './domain-event';
import type { EventType } from './event-type';
import { ExplorerService } from './services/explorer.service';

type DomainEventClass = Type<DomainEvent<Record<string, unknown>>> & { readonly eventType: EventType };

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
        const decodedMessage = EJSON.parse(content.toString('utf-8'));
        if (decodedMessage.eventType === eventType) {
          const event = Object.create(eventClass.prototype, Object.getOwnPropertyDescriptors(decodedMessage));
          await this.moduleRef.get(handlerClass, { strict: false }).handle(event);
        }
      },
    };
  }
}
