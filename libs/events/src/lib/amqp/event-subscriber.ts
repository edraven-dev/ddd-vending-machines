import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { z } from 'zod';
import {
  declaredDomainEventHandlers,
  type DomainEventClass,
  type DomainEventHandler,
  DomainEventHandlerMetadata,
  subscriptionOf,
} from '../application/on-domain-event.decorator';
import type { DomainEvent } from '../domain-event';
import { parseEventEnvelope } from '../event-envelope';
import { InvalidEventError } from '../invalid-event.error';
import { upcastPayload } from '../upcaster';
import type { Subscription } from './amqp-consumer';
import { AMQP_OPTIONS, type AmqpOptions } from './amqp.options';
import { AmqpService } from './amqp.service';

interface DiscoveredHandler {
  readonly name: string;
  readonly handlerClass: unknown;
  readonly instance: DomainEventHandler;
  readonly events: readonly DomainEventClass[];
  readonly subscription: string;
}

const isDomainEventHandler = (instance: unknown): instance is DomainEventHandler =>
  typeof instance === 'object' && instance !== null && 'handle' in instance && typeof instance.handle === 'function';

// Nest also finds the undecorated subclasses of a decorated handler
const isDecorated = (handlerClass: { readonly name: string }): boolean => subscriptionOf(handlerClass) !== undefined;

const decodeEvent = (eventClass: DomainEventClass, content: Buffer): DomainEvent<Record<string, unknown>> => {
  const envelope = parseEventEnvelope(content);
  if (envelope.eventType !== eventClass.eventType) {
    throw new InvalidEventError(`Expected a ${eventClass.eventType} event, got ${envelope.eventType}`);
  }
  const payload = eventClass.payloadSchema.safeParse(upcastPayload(envelope, eventClass));
  if (!payload.success) {
    throw new InvalidEventError(`${envelope.eventType} has an invalid payload: ${z.prettifyError(payload.error)}`);
  }
  return Object.create(
    eventClass.prototype,
    Object.getOwnPropertyDescriptors({
      ...envelope,
      schemaVersion: eventClass.schemaVersion,
      payload: payload.data,
    }),
  );
};

@Injectable()
export class EventSubscriber implements OnApplicationBootstrap {
  constructor(
    @Inject(AMQP_OPTIONS) private readonly options: AmqpOptions,
    private readonly amqpService: AmqpService,
    private readonly discoveryService: DiscoveryService,
    private readonly logger: Logger,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const handlers = this.discoverHandlers();
    this.warnAboutUnprovidedHandlers(handlers);
    const subscriptions = this.subscriptionsOf(handlers);
    for (const subscription of subscriptions) {
      await this.amqpService.subscribe(subscription);
    }
    if (subscriptions.length > 0) {
      this.logger.log(`Subscribed to ${subscriptions.map(({ queue }) => queue).join(', ')}`);
    }
  }

  private discoverHandlers(): DiscoveredHandler[] {
    return this.discoveryService
      .getProviders({ metadataKey: DomainEventHandlerMetadata.KEY })
      .filter((wrapper) => !wrapper.isAlias && isDecorated(wrapper.instance?.constructor ?? wrapper.metatype))
      .map((wrapper) => {
        const handlerClass = wrapper.metatype;
        const name = typeof handlerClass === 'function' ? handlerClass.name : String(wrapper.token);
        if (!wrapper.isDependencyTreeStatic()) {
          throw new Error(
            `${name} handles domain events, so it must be a singleton without request-scoped dependencies`,
          );
        }
        const metadata = this.discoveryService.getMetadataByDecorator(DomainEventHandlerMetadata, wrapper);
        const { instance } = wrapper;
        if (!metadata || !isDomainEventHandler(instance)) {
          throw new Error(`${name} must implement handle(event)`);
        }
        return { name, handlerClass, instance, events: metadata.events, subscription: metadata.subscription };
      });
  }

  private warnAboutUnprovidedHandlers(handlers: readonly DiscoveredHandler[]): void {
    for (const handlerClass of declaredDomainEventHandlers()) {
      if (!handlers.some((handler) => handler.handlerClass === handlerClass)) {
        this.logger.warn(`${handlerClass.name} is decorated with @OnDomainEvent, but no module provides it`);
      }
    }
  }

  private subscriptionsOf(handlers: readonly DiscoveredHandler[]): Subscription[] {
    const { appName } = this.options;
    const handlerByQueue = new Map<string, string>();
    return handlers.flatMap(({ name, instance, events, subscription }) =>
      events.map((eventClass) => {
        const queue = `q.${appName}.${eventClass.eventType}.${subscription}`;
        const otherHandler = handlerByQueue.get(queue);
        if (otherHandler) {
          throw new Error(
            `${appName} has more than one handler for ${eventClass.eventType} with subscription "${subscription}" (${otherHandler}, ${name})`,
          );
        }
        handlerByQueue.set(queue, name);
        return {
          queue,
          routingKey: `event.${eventClass.eventType}`,
          handler: async (content: Buffer) => {
            await instance.handle(decodeEvent(eventClass, content));
          },
        };
      }),
    );
  }
}
