import { Test } from '@nestjs/testing';
import { AMQP_OPTIONS } from '../lib/amqp/amqp.options';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventPublisher } from '../lib/event-publisher';
import { EventSubscriber } from '../lib/event-subscriber';
import { EventsModule } from '../lib/events.module';

describe('EventsModule', () => {
  it('should provide the AMQP service with the app name and URL, completed with the defaults', async () => {
    const module = await Test.createTestingModule({
      imports: [EventsModule.forRoot({ appName: 'test-app', url: 'amqp://localhost' })],
    }).compile();

    expect(module.get(AMQP_OPTIONS)).toStrictEqual({
      appName: 'test-app',
      url: 'amqp://localhost',
      prefetch: 10,
      publishTimeoutMs: 10_000,
      retry: { deliveryLimit: 15, minDelayMs: 2_000, maxDelayMs: 60_000 },
      startupTimeoutMs: 10_000,
      shutdownTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      heartbeatIntervalInSeconds: 5,
      reconnectTimeInSeconds: 5,
    });
    expect(module.get(AmqpService)).toBeInstanceOf(AmqpService);
    expect(module.get(EventPublisher)).toBeInstanceOf(EventPublisher);
    expect(module.get(EventSubscriber)).toBeInstanceOf(EventSubscriber);
  });

  it('should let an app override each default, including part of the retry policy', async () => {
    const module = await Test.createTestingModule({
      imports: [
        EventsModule.forRoot({
          appName: 'test-app',
          url: 'amqp://localhost',
          prefetch: 2,
          retry: { deliveryLimit: 3 },
        }),
      ],
    }).compile();

    expect(module.get(AMQP_OPTIONS)).toMatchObject({
      prefetch: 2,
      retry: { deliveryLimit: 3, minDelayMs: 2_000, maxDelayMs: 60_000 },
    });
  });
});
