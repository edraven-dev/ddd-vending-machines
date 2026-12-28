import { type EventManager, MikroORM } from '@mikro-orm/core';
import { EntityManager } from '@mikro-orm/postgresql';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { AmqpService } from '../lib/amqp/amqp.service';
import { OutboxRelay } from '../lib/outbox/outbox-relay';
import { OutboxRelayModule } from '../lib/outbox/outbox-relay.module';
import { OUTBOX_RELAY_OPTIONS, type OutboxRelayOptions } from '../lib/outbox/outbox-relay.options';
import { OutboxWakeSubscriber } from '../lib/outbox/outbox-wake.subscriber';

const registerSubscriber = vi.fn<EventManager['registerSubscriber']>();

@Global()
@Module({
  providers: [
    { provide: MikroORM, useValue: { em: { getEventManager: () => ({ registerSubscriber }) } } },
    { provide: EntityManager, useValue: {} },
    { provide: AmqpService, useValue: {} },
  ],
  exports: [MikroORM, EntityManager, AmqpService],
})
class AppGlobalsModule {}

describe('OutboxRelayModule', () => {
  let module: TestingModule | undefined;

  const compile = async (relayModule: DynamicModule): Promise<TestingModule> => {
    module = await Test.createTestingModule({ imports: [AppGlobalsModule, LoggerModule, relayModule] }).compile();
    return module;
  };

  afterEach(async () => {
    await module?.close();
    module = undefined;
  });

  it("should provide the relay with the default options, built on the app's ORM and AMQP service", async () => {
    const compiled = await compile(OutboxRelayModule.forRoot());

    expect(compiled.get<OutboxRelayOptions>(OUTBOX_RELAY_OPTIONS)).toStrictEqual({
      pollIntervalMs: 1_000,
      batchSize: 100,
      maxRetryDelayMs: 30_000,
      shutdownTimeoutMs: 10_000,
    });
    expect(compiled.get(OutboxRelay)).toBeInstanceOf(OutboxRelay);
  });

  it("should register the wake subscriber with the app's ORM", async () => {
    await compile(OutboxRelayModule.forRoot());

    expect(registerSubscriber).toHaveBeenCalledExactlyOnceWith(expect.any(OutboxWakeSubscriber));
  });

  it.each([
    [
      { pollIntervalMs: 250 },
      { pollIntervalMs: 250, batchSize: 100, maxRetryDelayMs: 30_000, shutdownTimeoutMs: 10_000 },
    ],
    [{ batchSize: 10 }, { pollIntervalMs: 1_000, batchSize: 10, maxRetryDelayMs: 30_000, shutdownTimeoutMs: 10_000 }],
    [
      { maxRetryDelayMs: 5_000 },
      { pollIntervalMs: 1_000, batchSize: 100, maxRetryDelayMs: 5_000, shutdownTimeoutMs: 10_000 },
    ],
    [
      { shutdownTimeoutMs: 500 },
      { pollIntervalMs: 1_000, batchSize: 100, maxRetryDelayMs: 30_000, shutdownTimeoutMs: 500 },
    ],
  ])('should let an app override %j and keep the other defaults', async (overrides, expected) => {
    const compiled = await compile(OutboxRelayModule.forRoot(overrides));

    expect(compiled.get<OutboxRelayOptions>(OUTBOX_RELAY_OPTIONS)).toStrictEqual(expected);
  });
});
