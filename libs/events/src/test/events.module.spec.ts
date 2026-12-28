import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { AMQP_OPTIONS } from '../lib/amqp/amqp.options';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventSubscriber } from '../lib/amqp/event-subscriber';
import { EventsModule } from '../lib/amqp/events.module';

describe('EventsModule', () => {
  it('should provide the AMQP service with the app name and URL, completed with the defaults', async () => {
    const module = await Test.createTestingModule({
      imports: [
        LoggerModule,
        EventsModule.forRootAsync({ useFactory: () => ({ appName: 'test-app', url: 'amqp://localhost' }) }),
      ],
    }).compile();

    expect(module.get(AMQP_OPTIONS)).toStrictEqual({
      appName: 'test-app',
      url: 'amqp://localhost',
      prefetch: 10,
      publishTimeoutMs: 10_000,
      retry: { deliveryLimit: 15, minDelayMs: 2_000, maxDelayMs: 60_000 },
      maxQueueLength: 100_000,
      startupTimeoutMs: 10_000,
      shutdownTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      heartbeatIntervalInSeconds: 5,
      reconnectTimeInSeconds: 5,
    });
    expect(module.get(AmqpService)).toBeInstanceOf(AmqpService);
    expect(module.get(EventSubscriber)).toBeInstanceOf(EventSubscriber);
  });

  it('should let an app override each default, including part of the retry policy', async () => {
    const module = await Test.createTestingModule({
      imports: [
        LoggerModule,
        EventsModule.forRootAsync({
          useFactory: () => ({
            appName: 'test-app',
            url: 'amqp://localhost',
            prefetch: 2,
            retry: { deliveryLimit: 3 },
            maxQueueLength: 500,
          }),
        }),
      ],
    }).compile();

    expect(module.get(AMQP_OPTIONS)).toMatchObject({
      prefetch: 2,
      retry: { deliveryLimit: 3, minDelayMs: 2_000, maxDelayMs: 60_000 },
      maxQueueLength: 500,
    });
  });

  it('should build the options from what the app injects', async () => {
    @Module({ providers: [{ provide: 'BROKER_URL', useValue: 'amqp://broker' }], exports: ['BROKER_URL'] })
    @Global()
    class SettingsModule {}

    const module = await Test.createTestingModule({
      imports: [
        SettingsModule,
        LoggerModule,
        EventsModule.forRootAsync({
          inject: ['BROKER_URL'],
          useFactory: async (url: string) => ({ appName: 'test-app', url }),
        }),
      ],
    }).compile();

    expect(module.get(AMQP_OPTIONS)).toMatchObject({ appName: 'test-app', url: 'amqp://broker' });
  });
});
