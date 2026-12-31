import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { AmqpModule } from '../lib/amqp/amqp.module';
import { AmqpService } from '../lib/amqp/amqp.service';
import { brokerRefusal, connections, FakeChannel, fakeConnect, lastConnection } from './support/fake-amqp';

vi.mock('amqp-connection-manager', async () => ({ connect: (await import('./support/fake-amqp')).fakeConnect }));

const options = { appName: 'test-app', url: 'amqp://localhost', startupTimeoutMs: 1_000 };

describe('AmqpService', () => {
  let service: AmqpService;

  const connectionOf = (role: 'publisher' | 'consumer') => {
    const index = role === 'publisher' ? 0 : 1;
    const connection = connections[index];
    if (!connection) {
      throw new Error(`No ${role} connection`);
    }
    return connection;
  };

  beforeEach(async () => {
    connections.length = 0;
    const module = await Test.createTestingModule({
      imports: [LoggerModule, AmqpModule.forRootAsync({ useFactory: () => options })],
    }).compile();
    service = module.get(AmqpService);
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await service.onApplicationShutdown();
    vi.restoreAllMocks();
  });

  it('should open only the publisher connection when the module initialises', () => {
    service.onModuleInit();

    expect(fakeConnect).toHaveBeenCalledOnce();
    expect(fakeConnect).toHaveBeenCalledWith(
      'amqp://localhost',
      expect.objectContaining({
        connectionOptions: expect.objectContaining({ clientProperties: { connection_name: 'test-app:publisher' } }),
      }),
    );
  });

  it('should fail to bootstrap when the broker refuses to set up the publisher', async () => {
    const channel = new FakeChannel();
    channel.assertExchange.mockRejectedValueOnce(
      brokerRefusal("PRECONDITION_FAILED - inequivalent arg 'alternate-exchange'"),
    );
    service.onModuleInit();
    const bootstrapping = service.onApplicationBootstrap();

    await lastConnection().connect(channel);

    await expect(bootstrapping).rejects.toThrow("PRECONDITION_FAILED - inequivalent arg 'alternate-exchange'");
  });

  it('should bootstrap, not ready, while the broker is unreachable', async () => {
    service.onModuleInit();
    const bootstrapping = service.onApplicationBootstrap();

    lastConnection().failToConnect('connect ECONNREFUSED 127.0.0.1:5672');

    await expect(bootstrapping).resolves.toBeUndefined();
    expect(service.readiness()).toStrictEqual(['publisher: connection failed: connect ECONNREFUSED 127.0.0.1:5672']);
  });

  it('should combine the readiness of the publisher and of every subscription', async () => {
    service.onModuleInit();
    await connectionOf('publisher').connect();
    const subscribing = service.subscribe({ queue: 'q.first', routingKey: 'event.first', handler: () => undefined });
    connectionOf('consumer').failToConnect();
    await subscribing;
    expect(service.readiness()).toStrictEqual(['q.first: not consuming']);

    await connectionOf('consumer').connect();

    expect(service.readiness()).toStrictEqual([]);
  });

  it('should publish on the publisher connection', async () => {
    service.onModuleInit();
    await connectionOf('publisher').connect();

    await service.publish('event.atm.created', Buffer.from('{}'), { messageId: 'event-1' });

    expect(connectionOf('publisher').wrapper.publish).toHaveBeenCalledWith(
      'ex.vending-machines.events.incoming',
      'event.atm.created',
      Buffer.from('{}'),
      expect.objectContaining({ messageId: 'event-1' }),
    );
  });

  it('should stop consuming before shutdown, then close the consumer and the publisher', async () => {
    const steps: string[] = [];
    service.onModuleInit();
    await connectionOf('publisher').connect();
    const subscribing = service.subscribe({ queue: 'q.first', routingKey: 'event.first', handler: () => undefined });
    const channel = await connectionOf('consumer').connect();
    await subscribing;
    channel.cancel.mockImplementation(async (consumerTag) => {
      steps.push('cancel consumer');
      return { consumerTag };
    });
    connectionOf('consumer').close.mockImplementation(async () => {
      steps.push('close consumer connection');
    });
    connectionOf('publisher').close.mockImplementation(async () => {
      steps.push('close publisher connection');
    });

    await service.beforeApplicationShutdown();
    expect(steps).toStrictEqual(['cancel consumer']);
    await service.onApplicationShutdown();

    expect(steps).toStrictEqual(['cancel consumer', 'close consumer connection', 'close publisher connection']);
  });

  it('should give each connection 1 s to close', async () => {
    const warn = vi.spyOn(Logger, 'warn');
    vi.useFakeTimers();
    try {
      service.onModuleInit();
      await connectionOf('publisher').connect();
      const subscribing = service.subscribe({ queue: 'q.first', routingKey: 'event.first', handler: () => undefined });
      await connectionOf('consumer').connect();
      await subscribing;
      const neverClosed = new Promise<void>(() => undefined);
      connectionOf('consumer').close.mockReturnValue(neverClosed);
      connectionOf('publisher').close.mockReturnValue(neverClosed);
      let closed = false;

      const closing = service.onApplicationShutdown().then(() => {
        closed = true;
      });
      await vi.advanceTimersByTimeAsync(1_999);
      expect(closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);

      expect(closed).toBe(true);
      await closing;
      const warning = 'The connection to RabbitMQ did not close within 1000 ms; shutting down without it';
      expect(warn.mock.calls).toStrictEqual([
        [warning, 'AmqpConsumer'],
        [warning, 'AmqpPublisher'],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should shut down before it was initialised, and twice, without failing', async () => {
    await service.beforeApplicationShutdown();
    await service.onApplicationShutdown();
    await service.onApplicationShutdown();

    expect(fakeConnect).not.toHaveBeenCalled();
  });
});
