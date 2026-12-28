import { Inject, Logger, Module, type Provider, Scope, type Type } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import type { MockInstance } from 'vitest';
import { z } from 'zod';
import { BalanceChangedEvent, MoneyLoadedEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { AMQP_OPTIONS, resolveAmqpOptions } from '../lib/amqp/amqp.options';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventSubscriber } from '../lib/amqp/event-subscriber';
import { type DomainEventHandler, OnDomainEvent } from '../lib/application/on-domain-event.decorator';
import { DomainEvent } from '../lib/domain-event';
import { EventType } from '../lib/event-type';
import { InvalidEventError } from '../lib/invalid-event.error';
import type { Upcasters } from '../lib/upcaster';

class RecordingHandler<TEvent extends DomainEvent<Record<string, unknown>>> implements DomainEventHandler<TEvent> {
  readonly received: TEvent[] = [];

  handle(event: TEvent): void {
    this.received.push(event);
  }
}

@OnDomainEvent(BalanceChangedEvent, 'projection')
class ProjectionHandler extends RecordingHandler<BalanceChangedEvent> {}

@OnDomainEvent(BalanceChangedEvent, 'audit')
class AuditHandler extends RecordingHandler<BalanceChangedEvent> {}

@OnDomainEvent(BalanceChangedEvent, 'projection')
class AnotherProjectionHandler extends RecordingHandler<BalanceChangedEvent> {}

@OnDomainEvent([BalanceChangedEvent, MoneyLoadedEvent], 'multi')
class MultiEventHandler extends RecordingHandler<BalanceChangedEvent | MoneyLoadedEvent> {}

class UndecoratedProjectionHandler extends ProjectionHandler {}

class SecondVersionEvent extends DomainEvent<Record<string, never>> {
  static override readonly eventType = EventType.AtmCreated;
  static override readonly schemaVersion = 2;
  static override readonly payloadSchema = z.object({});
}

@OnDomainEvent(SecondVersionEvent, 'second-version')
class SecondVersionHandler extends RecordingHandler<SecondVersionEvent> {}

class ThirdVersionEvent extends DomainEvent<{ versions: string }> {
  static override readonly eventType = EventType.AtmDeleted;
  static override readonly schemaVersion = 3;
  static override readonly payloadSchema = z.object({ versions: z.string().max(10) });
  static override readonly upcasters: Upcasters = {
    1: ({ versions }) => ({ versions: `${String(versions)}, 2` }),
    2: ({ versions }) => ({ versions: `${String(versions)}, 3` }),
  };
}

@OnDomainEvent(ThirdVersionEvent, 'third-version')
class ThirdVersionHandler extends RecordingHandler<ThirdVersionEvent> {}

@OnDomainEvent(MoneyLoadedEvent, 'per-request')
class PerRequestHandler extends RecordingHandler<MoneyLoadedEvent> {
  constructor(@Inject('REQUEST_SCOPED') readonly dependency: object) {
    super();
  }
}

@Module({ providers: [ProjectionHandler] })
class ProjectionModule {}

@Module({ providers: [AuditHandler] })
class AuditModule {}

@Module({ providers: [ProjectionHandler] })
class OtherProjectionModule {}

describe('EventSubscriber', () => {
  const amqpService = { subscribe: vi.fn<AmqpService['subscribe']>() };
  let logInfo: MockInstance<typeof Logger.log>;
  let logWarn: MockInstance<typeof Logger.warn>;

  const bootstrapWith = async ({ imports = [], providers = [] }: { imports?: Type[]; providers?: Provider[] }) => {
    const module = await Test.createTestingModule({
      imports: [DiscoveryModule, LoggerModule, ...imports],
      providers: [
        EventSubscriber,
        { provide: AmqpService, useValue: amqpService },
        { provide: AMQP_OPTIONS, useValue: resolveAmqpOptions({ appName: 'test', url: 'amqp://unused' }) },
        ...providers,
      ],
    }).compile();
    await module.get(EventSubscriber).onApplicationBootstrap();
    return module;
  };

  const subscriptions = () => amqpService.subscribe.mock.calls.map(([{ routingKey, queue }]) => [routingKey, queue]);

  beforeEach(() => {
    logInfo = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    logWarn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should subscribe every decorated provider, across modules, on a queue named after the app, the event type and the subscription', async () => {
    await bootstrapWith({ imports: [ProjectionModule, AuditModule] });

    expect(subscriptions()).toStrictEqual([
      ['event.atm.balance-changed', 'q.test.atm.balance-changed.projection'],
      ['event.atm.balance-changed', 'q.test.atm.balance-changed.audit'],
    ]);
  });

  it('should subscribe a handler of several event types to each of them', async () => {
    await bootstrapWith({ providers: [MultiEventHandler] });

    expect(subscriptions()).toStrictEqual([
      ['event.atm.balance-changed', 'q.test.atm.balance-changed.multi'],
      ['event.money.loaded', 'q.test.money.loaded.multi'],
    ]);
  });

  it('should log the queues it subscribed to', async () => {
    await bootstrapWith({ imports: [ProjectionModule, AuditModule] });

    expect(logInfo).toHaveBeenCalledWith(
      'Subscribed to q.test.atm.balance-changed.projection, q.test.atm.balance-changed.audit',
      'EventSubscriber',
    );
  });

  it('should ignore a subclass that is not decorated itself', async () => {
    await bootstrapWith({ providers: [UndecoratedProjectionHandler] });

    expect(subscriptions()).toStrictEqual([]);
  });

  it('should subscribe a handler that a factory creates', async () => {
    await bootstrapWith({ providers: [{ provide: 'projection', useFactory: () => new ProjectionHandler() }] });

    expect(subscriptions()).toStrictEqual([['event.atm.balance-changed', 'q.test.atm.balance-changed.projection']]);
  });

  it('should subscribe a handler that is also provided under another token only once', async () => {
    await bootstrapWith({ providers: [ProjectionHandler, { provide: 'projection', useExisting: ProjectionHandler }] });

    expect(subscriptions()).toStrictEqual([['event.atm.balance-changed', 'q.test.atm.balance-changed.projection']]);
  });

  it('should refuse two handlers of one event type with the same subscription', async () => {
    await expect(bootstrapWith({ providers: [ProjectionHandler, AnotherProjectionHandler] })).rejects.toThrow(
      'test has more than one handler for atm.balance-changed with subscription "projection" (ProjectionHandler, AnotherProjectionHandler)',
    );
  });

  it('should refuse a handler that two modules provide', async () => {
    await expect(bootstrapWith({ imports: [ProjectionModule, OtherProjectionModule] })).rejects.toThrow(
      'test has more than one handler for atm.balance-changed with subscription "projection" (ProjectionHandler, ProjectionHandler)',
    );
  });

  it('should refuse a handler with request-scoped dependencies', async () => {
    await expect(
      bootstrapWith({
        providers: [PerRequestHandler, { provide: 'REQUEST_SCOPED', useFactory: () => ({}), scope: Scope.REQUEST }],
      }),
    ).rejects.toThrow(
      'PerRequestHandler handles domain events, so it must be a singleton without request-scoped dependencies',
    );
  });

  it('should warn about a decorated handler that no module provides', async () => {
    await bootstrapWith({ providers: [AuditHandler] });

    expect(logWarn).toHaveBeenCalledWith(
      'ProjectionHandler is decorated with @OnDomainEvent, but no module provides it',
      'EventSubscriber',
    );
    expect(logWarn).not.toHaveBeenCalledWith(
      'AuditHandler is decorated with @OnDomainEvent, but no module provides it',
      'EventSubscriber',
    );
  });

  it('should hand over the current version, and refuse an older one that the event class has no upcaster for', async () => {
    const module = await bootstrapWith({ providers: [SecondVersionHandler] });
    const subscription = amqpService.subscribe.mock.lastCall?.[0];
    assert(subscription, 'SecondVersionHandler should be subscribed');
    const event = new SecondVersionEvent({ aggregateId: Id.generate(), aggregateType: AggregateType.Atm, payload: {} });
    const body: Record<string, unknown> = EJSON.parse(EJSON.stringify(event));
    const unversionedBody = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'schemaVersion'));
    const refusal = new InvalidEventError('atm.created has no upcaster for schema version 1');

    await subscription.handler(Buffer.from(EJSON.stringify(event)));
    await expect(subscription.handler(Buffer.from(EJSON.stringify({ ...body, schemaVersion: 1 })))).rejects.toThrow(
      refusal,
    );
    await expect(subscription.handler(Buffer.from(EJSON.stringify(unversionedBody)))).rejects.toThrow(refusal);

    expect(module.get(SecondVersionHandler).received).toStrictEqual([event]);
  });

  describe('with a handler of an event class at version 3', () => {
    const versionThree = (versions: string) =>
      new ThirdVersionEvent({ aggregateId: Id.generate(), aggregateType: AggregateType.Atm, payload: { versions } });

    const unversioned = ({ eventId, eventType, timestamp, aggregateId, aggregateType }: ThirdVersionEvent) => ({
      eventId,
      eventType,
      timestamp,
      aggregateId,
      aggregateType,
    });

    const subscribe = async () => {
      const module = await bootstrapWith({ providers: [ThirdVersionHandler] });
      const subscription = amqpService.subscribe.mock.lastCall?.[0];
      assert(subscription, 'ThirdVersionHandler should be subscribed');
      return {
        received: module.get(ThirdVersionHandler).received,
        deliver: async (body: Record<string, unknown>) => subscription.handler(Buffer.from(EJSON.stringify(body))),
      };
    };

    it.each([
      { name: 'version 1', older: { schemaVersion: 1, payload: { versions: '1' } }, versions: '1, 2, 3' },
      { name: 'version 1 without its number', older: { payload: { versions: '1' } }, versions: '1, 2, 3' },
      { name: 'version 2', older: { schemaVersion: 2, payload: { versions: '2' } }, versions: '2, 3' },
    ])('should hand over an event of $name as version 3, with its upcast payload', async ({ older, versions }) => {
      const { received, deliver } = await subscribe();
      const event = versionThree(versions);

      await deliver({ ...unversioned(event), ...older });

      expect(received).toStrictEqual([event]);
      expect(received[0]).toBeInstanceOf(ThirdVersionEvent);
    });

    it('should refuse an older event whose upcast payload the schema rejects, without handing it over', async () => {
      const { received, deliver } = await subscribe();
      const older = { ...unversioned(versionThree('3')), schemaVersion: 2, payload: { versions: 'too long' } };

      await expect(deliver(older)).rejects.toThrow(
        new InvalidEventError(
          'atm.deleted has an invalid payload: ✖ Too big: expected string to have <=10 characters\n  → at versions',
        ),
      );
      expect(received).toStrictEqual([]);
    });
  });

  it('should subscribe one queue after another and stop at the first failure', async () => {
    const refusal = new Error('PRECONDITION_FAILED');
    amqpService.subscribe.mockRejectedValueOnce(refusal);

    await expect(bootstrapWith({ imports: [ProjectionModule, AuditModule] })).rejects.toBe(refusal);

    expect(subscriptions()).toStrictEqual([['event.atm.balance-changed', 'q.test.atm.balance-changed.projection']]);
  });
});
