export * from './event-declarations';
export * from './lib/aggregate-type';
export * from './lib/domain-event';
export * from './lib/event-type';
export * from './lib/event-envelope';
export * from './lib/events.module';
export * from './lib/invalid-event.error';
export {
  type DomainEventClass,
  type DomainEventHandler,
  type DomainEventSubscription,
  OnDomainEvent,
  subscriptionOf,
} from './lib/on-domain-event.decorator';
