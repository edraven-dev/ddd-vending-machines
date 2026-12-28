import { applyDecorators, Injectable, type Type } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { z } from 'zod';
import { DomainEvent } from '../domain-event';
import type { EventType } from '../event-type';
import type { Upcasters } from '../upcaster';

export type DomainEventClass = Type<DomainEvent<Record<string, unknown>>> & {
  readonly eventType: EventType;
  readonly schemaVersion: number;
  readonly payloadSchema: z.ZodType<Record<string, unknown>>;
  readonly upcasters?: Upcasters;
};

export interface DomainEventHandler<
  TEvent extends DomainEvent<Record<string, unknown>> = DomainEvent<Record<string, unknown>>,
> {
  handle(event: TEvent): Promise<void> | void;
}

export interface DomainEventSubscription {
  readonly events: readonly DomainEventClass[];
  readonly subscription: string;
}

export const DomainEventHandlerMetadata = DiscoveryService.createDecorator<DomainEventSubscription>();

const declaredHandlers = new Map<{ readonly name: string }, DomainEventSubscription>();

const subscriptionPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const checkSubscription = (handlerName: string, events: readonly DomainEventClass[], subscription: string): void => {
  if (!subscriptionPattern.test(subscription)) {
    throw new Error(`${handlerName} needs a kebab-case subscription, got ${JSON.stringify(subscription)}`);
  }
  if (events.length === 0) {
    throw new Error(`${handlerName} must handle at least one event`);
  }
  if (new Set(events).size !== events.length) {
    throw new Error(`${handlerName} lists an event more than once`);
  }
  for (const eventClass of events) {
    if (!(eventClass.prototype instanceof DomainEvent)) {
      throw new Error(`${handlerName} handles ${eventClass.name}, which is not a domain event`);
    }
    if (
      !Object.hasOwn(eventClass, 'eventType') ||
      !Object.hasOwn(eventClass, 'schemaVersion') ||
      !Object.hasOwn(eventClass, 'payloadSchema')
    ) {
      throw new Error(
        `${handlerName} handles ${eventClass.name}, which declares no eventType, schemaVersion or payloadSchema of its own`,
      );
    }
  }
};

export const OnDomainEvent =
  (events: DomainEventClass | DomainEventClass[], subscription: string): ClassDecorator =>
  (target) => {
    const eventClasses = Array.isArray(events) ? events : [events];
    checkSubscription(target.name, eventClasses, subscription);
    const metadata = { events: eventClasses, subscription };
    declaredHandlers.set(target, metadata);
    applyDecorators(Injectable(), DomainEventHandlerMetadata(metadata))(target);
  };

export const subscriptionOf = (handlerClass: { readonly name: string }): DomainEventSubscription | undefined =>
  declaredHandlers.get(handlerClass);

export const declaredDomainEventHandlers = (): { readonly name: string }[] => [...declaredHandlers.keys()];
