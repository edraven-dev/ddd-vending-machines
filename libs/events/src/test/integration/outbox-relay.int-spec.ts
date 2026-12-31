import { EntityManager, MikroORM } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { trace } from '@opentelemetry/api';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { databaseLimits } from '@vending-machines/shared/database';
import type { GetMessage } from 'amqplib';
import { EJSON } from 'bson';
import { recordSpans } from '../../../../../tools/vitest/record-spans';
import { MoneyLoadedEvent, MoneyUnloadedEvent } from '../../event-declarations';
import { AggregateType } from '../../lib/aggregate-type';
import { AmqpService } from '../../lib/amqp/amqp.service';
import { assertEventsExchange, assertSubscription, deadLetterQueueOf } from '../../lib/amqp/amqp.topology';
import { deferred } from '../../lib/amqp/amqp.util';
import { EXCHANGE_NAME } from '../../lib/amqp/constants';
import { EventType } from '../../lib/event-type';
import { OutboxRelay } from '../../lib/outbox/outbox-relay';
import {
  OUTBOX_RELAY_OPTIONS,
  type OutboxRelayModuleOptions,
  resolveOutboxRelayOptions,
} from '../../lib/outbox/outbox-relay.options';
import { OutboxWakeSubscriber } from '../../lib/outbox/outbox-wake.subscriber';
import { OutboxEntity } from '../../lib/outbox/outbox.entity';
import { Inspector, TestVhost } from './support/broker';
import { config, env } from './support/env';
import { type OutboxApp, type OutboxAppOptions, resetDatabase, startOutboxApp } from './support/outbox-app';
import { loggedWith, type Logs, muteLogs, sleep, startService, stopService } from './support/service';
import { TcpProxy } from './support/tcp-proxy';

describe('Relaying the outbox to RabbitMQ', () => {
  recordSpans();
  const vhost = new TestVhost('events-int-outbox-relay');
  const apps: OutboxApp[] = [];
  const relays: OutboxRelay[] = [];
  const services: AmqpService[] = [];
  const proxies: TcpProxy[] = [];
  const queues: string[] = [];
  const limitedTransactions = { driverOptions: { options: '-c transaction_timeout=300' } };
  let inspector: Inspector;
  let logs: Logs;

  const start = async (options: Partial<OutboxAppOptions> = {}): Promise<OutboxApp> => {
    const app = await startOutboxApp({ amqpUrl: vhost.url(), ...options });
    apps.push(app);
    return app;
  };

  const startSecondRelay = async (app: OutboxApp, options: OutboxRelayModuleOptions): Promise<AmqpService> => {
    const service = await startService(vhost.url());
    services.push(service);
    await service.onApplicationBootstrap();
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        OutboxRelay,
        OutboxWakeSubscriber,
        { provide: OUTBOX_RELAY_OPTIONS, useValue: resolveOutboxRelayOptions({ maxRetryDelayMs: 400, ...options }) },
        { provide: MikroORM, useValue: app.orm },
        { provide: AmqpService, useValue: service },
      ],
    }).compile();
    const relay = module.get(OutboxRelay);
    relays.push(relay);
    relay.onApplicationBootstrap();
    return service;
  };

  const startProxy = async (targetHost?: string, targetPort?: number): Promise<TcpProxy> => {
    const proxy = new TcpProxy(targetHost, targetPort);
    proxies.push(proxy);
    await proxy.start();
    return proxy;
  };

  const stoppedProxy = async (): Promise<TcpProxy> => {
    const proxy = await startProxy();
    await proxy.stop();
    return proxy;
  };

  const through = (proxy: TcpProxy) => vhost.url({ host: '127.0.0.1', port: proxy.port });

  const bindQueue = async (queue: string, eventType: EventType = EventType.MoneyLoaded): Promise<void> => {
    queues.push(queue);
    await inspector.run(async (channel) => {
      await assertEventsExchange(channel);
      await channel.assertQueue(queue, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
      await channel.bindQueue(queue, EXCHANGE_NAME, `event.${eventType}`);
    });
  };

  const declareSubscription = async (queue: string, maxQueueLength: number): Promise<void> => {
    queues.push(queue, deadLetterQueueOf(queue));
    await inspector.run(async (channel) => {
      await assertEventsExchange(channel);
      await assertSubscription(
        channel,
        { queue, routingKey: `event.${EventType.MoneyLoaded}` },
        { retry: { deliveryLimit: 2, minDelayMs: 100, maxDelayMs: 300 }, maxQueueLength },
      );
    });
  };

  const declareFullSubscription = async (queue: string): Promise<void> => {
    await declareSubscription(queue, 1);
    await inspector.publish('', queue, 'filler');
    await inspector.publish('', queue, 'filler');
  };

  const setRetryAt = async (app: OutboxApp, { eventId }: { eventId: string }, retryAt: Date): Promise<void> => {
    await app.orm.em.fork().nativeUpdate(OutboxEntity, { eventId }, { retryAt });
  };

  const messagesIn = (queue: string, count: number, timeout = 3_000) =>
    vi.waitFor(async () => expect(await inspector.messageCount(queue)).toBe(count), { timeout });

  const takeAll = (queue: string): Promise<GetMessage[]> =>
    inspector.run(async (channel) => {
      const messages: GetMessage[] = [];
      let message = await channel.get(queue, { noAck: true });
      while (message !== false) {
        messages.push(message);
        message = await channel.get(queue, { noAck: true });
      }
      return messages;
    });

  const outboxEmptied = (app: OutboxApp, timeout = 3_000) =>
    vi.waitFor(async () => expect(await app.rows()).toStrictEqual([]), { timeout });

  const idsOf = (items: readonly { eventId: string }[]): string[] => items.map(({ eventId }) => eventId);

  const messageIdOf = ({ properties }: GetMessage): string => String(properties.messageId);

  const retryTimesOf = (rows: readonly OutboxEntity[]) => rows.map(({ retryAt }) => retryAt);

  const relayWarnings = () =>
    logs.warn.mock.calls.filter(
      ([message]) => typeof message === 'string' && message.startsWith('Relaying the outbox failed'),
    );

  const recoveries = (): number[] =>
    logs.log.mock.calls.flatMap(([message]) => {
      const match =
        typeof message === 'string'
          ? /^Relaying the outbox works again after (\d+) failed attempts?$/.exec(message)
          : null;
      return match === null ? [] : [Number(match[1])];
    });

  const failedAttemptsBeforeRecovery = async (): Promise<number> => {
    await vi.waitFor(() => expect(recoveries()).toHaveLength(1));
    return recoveries()[0];
  };

  const moneyLoaded = () =>
    new MoneyLoadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
    });

  const moneyUnloaded = () =>
    new MoneyUnloadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.SnackMachine,
      payload: { unloadedMoney: [0, 1, 0, 0, 0, 0] },
    });

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
  });

  beforeEach(async () => {
    logs = muteLogs();
    await resetDatabase();
  });

  afterEach(async () => {
    for (const relay of relays.splice(0)) {
      await relay.beforeApplicationShutdown();
    }
    for (const service of services.splice(0)) {
      await stopService(service);
    }
    for (const app of apps.splice(0).reverse()) {
      await app.close();
    }
    for (const proxy of proxies.splice(0)) {
      await proxy.stop();
    }
    for (const queue of queues.splice(0)) {
      await inspector.deleteQueue(queue);
    }
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await inspector.close();
    await vhost.delete();
  });

  describe('publishing', () => {
    it('should publish at startup the rows that an app without a relay committed, and empty the outbox', async () => {
      const writer = await start({ relay: false });
      const events = [moneyLoaded(), moneyLoaded(), moneyLoaded()];
      await writer.record(events.slice(0, 2));
      await writer.record(events.slice(2));
      expect(idsOf(await writer.rows())).toStrictEqual(idsOf(events));
      await writer.close();
      await bindQueue('q.relay.startup');

      const relaying = await start({ relay: { pollIntervalMs: 60_000 } });

      await messagesIn('q.relay.startup', 3);
      await outboxEmptied(relaying);
      expect((await takeAll('q.relay.startup')).map(messageIdOf).toSorted()).toStrictEqual(idsOf(events).toSorted());
    });

    it('should empty the outbox once its events are published, and publish nothing again', async () => {
      const app = await start();
      await bindQueue('q.relay.drained');
      const events = [moneyLoaded(), moneyLoaded(), moneyLoaded()];

      await app.record(events);

      await messagesIn('q.relay.drained', 3);
      await outboxEmptied(app);
      await sleep(500);
      await expect(inspector.messageCount('q.relay.drained')).resolves.toBe(3);
      expect(await app.rows()).toStrictEqual([]);
    });

    it('should keep the row of an event that the broker nacks, and publish it once its queue has room', async () => {
      const app = await start();
      await declareFullSubscription('q.relay.full');
      await bindQueue('q.relay.room', EventType.MoneyUnloaded);
      const nacked = moneyLoaded();
      const confirmed = moneyUnloaded();

      await app.record([nacked, confirmed]);

      await vi.waitFor(
        () => expect(loggedWith(logs.warn, 'Publishing event.money.loaded failed: message nacked')).toBe(true),
        { timeout: 3_000 },
      );
      expect(idsOf(await app.rows())).toStrictEqual([nacked.eventId]);
      expect(loggedWith(logs.warn, 'The broker refused 1 of 2 events, retrying them in 400 ms')).toBe(true);
      expect(relayWarnings()).toStrictEqual([]);
      await messagesIn('q.relay.room', 1);
      expect((await takeAll('q.relay.room')).map(messageIdOf)).toStrictEqual([confirmed.eventId]);
      await inspector.run((channel) => channel.purgeQueue('q.relay.full'));

      await messagesIn('q.relay.full', 1);
      await outboxEmptied(app);
      expect((await takeAll('q.relay.full')).map(messageIdOf)).toStrictEqual([nacked.eventId]);
    });

    it('should deliver an event to a queue with room while another queue of its routing key is full, and again with the same id once that one has room', async () => {
      const app = await start();
      await declareFullSubscription('q.relay.fan-out.full');
      await bindQueue('q.relay.fan-out.room');
      const publish = app.amqpService.publish.bind(app.amqpService);
      const fullQueuePurged = deferred();
      vi.spyOn(app.amqpService, 'publish')
        .mockImplementationOnce(publish)
        .mockImplementationOnce(async (...args) => {
          await fullQueuePurged.promise;
          return publish(...args);
        });
      const event = moneyLoaded();

      await app.record([event]);

      await vi.waitFor(
        () => expect(loggedWith(logs.warn, 'Publishing event.money.loaded failed: message nacked')).toBe(true),
        { timeout: 3_000 },
      );
      await messagesIn('q.relay.fan-out.room', 1);
      expect(idsOf(await app.rows())).toStrictEqual([event.eventId]);
      await inspector.run((channel) => channel.purgeQueue('q.relay.fan-out.full'));
      fullQueuePurged.resolve();

      await messagesIn('q.relay.fan-out.full', 1);
      await outboxEmptied(app);
      expect((await takeAll('q.relay.fan-out.full')).map(messageIdOf)).toStrictEqual([event.eventId]);
      expect((await takeAll('q.relay.fan-out.room')).map(messageIdOf)).toStrictEqual([event.eventId, event.eventId]);
    });

    it('should publish at once the events behind more refused ones than a batch holds', async () => {
      const app = await start({ relay: { batchSize: 2, pollIntervalMs: 60_000, maxRetryDelayMs: 60_000 } });
      await declareFullSubscription('q.relay.blocked');
      await bindQueue('q.relay.behind', EventType.MoneyUnloaded);
      const refused = Array.from({ length: 5 }, () => moneyLoaded());
      const behind = moneyUnloaded();

      await app.record([...refused, behind]);

      await messagesIn('q.relay.behind', 1);
      expect((await takeAll('q.relay.behind')).map(messageIdOf)).toStrictEqual([behind.eventId]);
      await vi.waitFor(async () => expect(idsOf(await app.rows())).toStrictEqual(idsOf(refused)));
      expect(retryTimesOf(await app.rows())).toStrictEqual(refused.map(() => expect.any(Date)));
      expect(relayWarnings()).toStrictEqual([]);
    });

    it('should publish new events first, then the refused ones that are due, and leave the others waiting', async () => {
      const writer = await start({ relay: false });
      const [justDue, longDue, waiting, fresh] = [moneyLoaded(), moneyLoaded(), moneyLoaded(), moneyLoaded()];
      await writer.record([justDue, longDue, waiting, fresh]);
      await setRetryAt(writer, justDue, new Date(Date.now() - 1_000));
      await setRetryAt(writer, longDue, new Date(Date.now() - 60_000));
      const waitsUntil = new Date(Date.now() + 60_000);
      await setRetryAt(writer, waiting, waitsUntil);
      await bindQueue('q.relay.order');

      await start({ relay: { batchSize: 1 } });

      await messagesIn('q.relay.order', 3);
      await vi.waitFor(async () => expect(idsOf(await writer.rows())).toStrictEqual([waiting.eventId]));
      await sleep(300);
      expect((await takeAll('q.relay.order')).map(messageIdOf)).toStrictEqual(idsOf([fresh, longDue, justDue]));
      expect(retryTimesOf(await writer.rows())).toStrictEqual([waitsUntil]);
    });

    it('should publish a persistent JSON message with the id, type and time of the event and its extended JSON', async () => {
      const app = await start();
      await bindQueue('q.relay.message');
      const event = moneyLoaded();

      await app.record([event]);

      await messagesIn('q.relay.message', 1);
      const message = await inspector.get('q.relay.message');
      assert(message, 'the event should be in the queue');
      expect(message.fields.routingKey).toBe(`event.${EventType.MoneyLoaded}`);
      expect(message.properties).toMatchObject({
        deliveryMode: 2,
        contentType: 'application/json',
        appId: 'int-test',
        messageId: event.eventId,
        type: event.eventType,
        timestamp: Math.floor(event.timestamp.getTime() / 1_000),
      });
      expect(Number.isInteger(message.properties.timestamp)).toBe(true);
      expect(message.content.toString()).toBe(EJSON.stringify(event));
      expect(EJSON.parse(message.content.toString())).toEqual(event);
    });

    it('should publish full batches back to back, long before the next poll', async () => {
      const app = await start({ relay: { batchSize: 10, pollIntervalMs: 60_000 } });
      await bindQueue('q.relay.batches');
      const events = Array.from({ length: 35 }, () => moneyLoaded());

      await app.record(events);

      await messagesIn('q.relay.batches', 35, 2_000);
      await outboxEmptied(app);
      expect((await takeAll('q.relay.batches')).map(messageIdOf).toSorted()).toStrictEqual(idsOf(events).toSorted());
    });

    it('should log no SQL while it polls an empty outbox, while a command still logs its own', async () => {
      const lines: string[] = [];
      const app = await start({ database: { debug: true, logger: (line) => void lines.push(line) } });
      await bindQueue('q.relay.quiet');
      const linesAtStartup = lines.length;

      await sleep(1_500);

      expect(lines.slice(linesAtStartup)).toStrictEqual([]);
      await app.record([moneyLoaded()]);
      expect(lines.some((line) => line.includes('insert into "outbox"'))).toBe(true);
      await messagesIn('q.relay.quiet', 1);
      await outboxEmptied(app);
      expect(
        lines.filter((line) => line.includes('skip locked') || line.includes('delete from "outbox"')),
      ).toStrictEqual([]);
    });

    it('should publish each event of a batch once when its confirms take longer than the transaction limit', async () => {
      const confirmDelayMs = 1_000;
      const app = await start({ database: limitedTransactions });
      await bindQueue('q.relay.late-confirms');
      const publish = app.amqpService.publish.bind(app.amqpService);
      vi.spyOn(app.amqpService, 'publish').mockImplementation(async (...args) => {
        await publish(...args);
        await sleep(confirmDelayMs);
      });
      const events = [moneyLoaded(), moneyLoaded(), moneyLoaded()];
      const recordedAt = Date.now();

      await app.record(events);

      await outboxEmptied(app);
      expect(Date.now() - recordedAt).toBeGreaterThanOrEqual(confirmDelayMs);
      expect((await takeAll('q.relay.late-confirms')).map(messageIdOf).toSorted()).toStrictEqual(
        idsOf(events).toSorted(),
      );
      expect(logs.warn).not.toHaveBeenCalled();
    });

    it('should still limit the transaction of a command on a connection that a batch has used', async () => {
      const app = await start({ database: { ...limitedTransactions, pool: { max: 1 } } });
      await bindQueue('q.relay.slow-command');
      await app.record([moneyLoaded()]);
      await outboxEmptied(app);

      const slowCommand = app.orm.em.transactional((em) =>
        em.getConnection().execute('select pg_sleep(1)', [], 'all', em.getTransactionContext()),
      );

      await expect(slowCommand).rejects.toThrow('terminating connection due to transaction timeout');
    });
  });

  describe('recovering', () => {
    it('should commit commands while the broker is unreachable, and publish each of their events once when it is back', async () => {
      const proxy = await stoppedProxy();
      const app = await start({ amqpUrl: through(proxy) });
      await bindQueue('q.relay.unreachable');
      const events = [moneyLoaded(), moneyLoaded(), moneyLoaded()];
      const durations: number[] = [];

      for (const event of events) {
        const startedAt = Date.now();
        await app.record([event]);
        durations.push(Date.now() - startedAt);
      }

      expect(Math.max(...durations)).toBeLessThan(500);
      expect(idsOf(await app.rows())).toStrictEqual(idsOf(events));
      await vi.waitFor(() => expect(relayWarnings()).toHaveLength(1), { timeout: 5_000 });
      expect(idsOf(await app.rows())).toStrictEqual(idsOf(events));
      expect(retryTimesOf(await app.rows())).toStrictEqual([null, null, null]);
      await proxy.start();

      await messagesIn('q.relay.unreachable', 3, 5_000);
      await outboxEmptied(app);
      await expect(failedAttemptsBeforeRecovery()).resolves.toBeGreaterThanOrEqual(1);
      await sleep(300);
      expect((await takeAll('q.relay.unreachable')).map(messageIdOf).toSorted()).toStrictEqual(
        idsOf(events).toSorted(),
      );
      expect(relayWarnings()).toHaveLength(1);
    });

    it.each([
      { state: 'fails until the broker is back', publishTimeoutMs: 1_000 },
      { state: 'waits for the broker', publishTimeoutMs: 10_000 },
    ])('should keep the trace of an event whose publishing $state', async ({ publishTimeoutMs }) => {
      const proxy = await stoppedProxy();
      const app = await start({ amqpUrl: through(proxy), amqp: { publishTimeoutMs } });
      await bindQueue('q.relay.trace');

      const { traceId } = await trace.getTracer('spec').startActiveSpan('request', async (span) => {
        await app.record([moneyLoaded()]);
        return span.spanContext();
      });
      await sleep(2_000);
      await proxy.start();

      await messagesIn('q.relay.trace', 1, 5_000);
      expect(relayWarnings()).toHaveLength(publishTimeoutMs < 2_000 ? 1 : 0);
      const [message] = await takeAll('q.relay.trace');
      expect(message.properties.headers).toMatchObject({
        traceparent: expect.stringMatching(new RegExp(`^00-${traceId}-`)),
      });
    });

    it('should publish an event again with the same id when its confirm is lost', async () => {
      const proxy = await startProxy();
      const app = await start({ amqpUrl: through(proxy) });
      await bindQueue('q.relay.unconfirmed');
      await vi.waitFor(() => expect(app.amqpService.readiness()).toStrictEqual([]), { timeout: 5_000 });
      const event = moneyLoaded();
      proxy.freeze();

      await app.record([event]);

      await messagesIn('q.relay.unconfirmed', 1);
      expect(idsOf(await app.rows())).toStrictEqual([event.eventId]);
      proxy.reset();
      await vi.waitFor(async () => expect(await inspector.messageCount('q.relay.unconfirmed')).toBeGreaterThan(1), {
        timeout: 5_000,
      });
      await outboxEmptied(app);
      const messages = await takeAll('q.relay.unconfirmed');
      expect(messages.length).toBeGreaterThan(1);
      expect(new Set(messages.map(messageIdOf))).toStrictEqual(new Set([event.eventId]));
      expect(new Set(messages.map(({ content }) => content.toString()))).toStrictEqual(
        new Set([EJSON.stringify(event)]),
      );
    });

    it('should publish an event again with the same id when deleting its row fails after the confirm', async () => {
      const app = await start();
      await bindQueue('q.relay.undeleted');
      vi.spyOn(EntityManager.prototype, 'nativeDelete').mockRejectedValueOnce(new Error('the connection was lost'));
      const event = moneyLoaded();

      await app.record([event]);

      await messagesIn('q.relay.undeleted', 2);
      await outboxEmptied(app);
      expect((await takeAll('q.relay.undeleted')).map(messageIdOf)).toStrictEqual([event.eventId, event.eventId]);
      expect(relayWarnings()).toStrictEqual([[expect.stringContaining('the connection was lost'), OutboxRelay.name]]);
    });

    it('should warn once during a 5 s broker outage', async () => {
      const proxy = await startProxy();
      const app = await start({ amqpUrl: through(proxy), amqp: { publishTimeoutMs: 2_000 } });
      await bindQueue('q.relay.outage');
      await vi.waitFor(() => expect(app.amqpService.readiness()).toStrictEqual([]), { timeout: 5_000 });
      const outageStartedAt = Date.now();
      await proxy.stop();
      const event = moneyLoaded();

      await app.record([event]);
      await sleep(5_000 - (Date.now() - outageStartedAt));
      await proxy.start();

      await messagesIn('q.relay.outage', 1, 5_000);
      await outboxEmptied(app);
      await expect(failedAttemptsBeforeRecovery()).resolves.toBeGreaterThanOrEqual(2);
      expect(relayWarnings()).toHaveLength(1);
    });

    it('should back off while Postgres is unreachable, and publish the pending rows once it is back', async () => {
      const databaseProxy = await startProxy(env.DB_HOST, env.DB_PORT);
      const brokerProxy = await stoppedProxy();
      const app = await start({
        amqpUrl: through(brokerProxy),
        database: { host: '127.0.0.1', port: databaseProxy.port },
      });
      await bindQueue('q.relay.database-outage');
      const publish = vi.spyOn(app.amqpService, 'publish');
      const pending = moneyLoaded();
      await app.record([pending]);
      await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));

      await databaseProxy.stop();

      await vi.waitFor(() => expect(relayWarnings()).toHaveLength(1), { timeout: 5_000 });
      await expect(app.record([moneyLoaded()])).rejects.toThrow('ECONNREFUSED');
      await sleep(1_000);
      expect(relayWarnings()).toHaveLength(1);
      await databaseProxy.start();
      await brokerProxy.start();

      await messagesIn('q.relay.database-outage', 1, 5_000);
      await outboxEmptied(app);
      expect((await takeAll('q.relay.database-outage')).map(messageIdOf)).toStrictEqual([pending.eventId]);
      await expect(failedAttemptsBeforeRecovery()).resolves.toBeGreaterThanOrEqual(2);
      expect(relayWarnings()).toHaveLength(1);
    });

    it('should go on once the connection to a Postgres that is gone without a word has been closed', async () => {
      const databaseProxy = await startProxy(env.DB_HOST, env.DB_PORT);
      const limits = databaseLimits(config, Logger);
      const app = await start({
        database: {
          host: '127.0.0.1',
          port: databaseProxy.port,
          driverOptions: { ...limits, stream: () => limits.stream().setTimeout(500) },
        },
      });
      await bindQueue('q.relay.silent-database');

      databaseProxy.silence();

      await vi.waitFor(() => expect(recoveries()).toStrictEqual([1]), { timeout: 5_000 });
      expect(relayWarnings()).toStrictEqual([
        [expect.stringContaining('Postgres has not answered for'), OutboxRelay.name],
      ]);
      await app.record([moneyLoaded()]);
      await messagesIn('q.relay.silent-database', 1);
    });
  });

  describe('running two relays on one database', () => {
    it('should publish each of 200 events exactly once', async () => {
      const app = await start({ relay: { batchSize: 10, pollIntervalMs: 60_000 } });
      await bindQueue('q.relay.two-relays');
      const secondService = await startSecondRelay(app, { batchSize: 10, pollIntervalMs: 60_000 });
      const firstPublishes = vi.spyOn(app.amqpService, 'publish');
      const secondPublishes = vi.spyOn(secondService, 'publish');
      const events = Array.from({ length: 200 }, () => moneyLoaded());

      await app.record(events);

      await messagesIn('q.relay.two-relays', 200, 5_000);
      await outboxEmptied(app);
      await sleep(300);
      const ids = (await takeAll('q.relay.two-relays')).map(messageIdOf);
      expect(ids).toHaveLength(200);
      expect(ids.toSorted()).toStrictEqual(idsOf(events).toSorted());
      expect(firstPublishes).toHaveBeenCalled();
      expect(secondPublishes).toHaveBeenCalled();
    });

    it('should let neither relay publish a refused event again before its retry time', async () => {
      const relay = { pollIntervalMs: 50, maxRetryDelayMs: 1_500 };
      const app = await start({ relay });
      await declareFullSubscription('q.relay.retry-time');
      const publishedAt: number[] = [];
      for (const service of [app.amqpService, await startSecondRelay(app, relay)]) {
        const publish = service.publish.bind(service);
        vi.spyOn(service, 'publish').mockImplementation(async (...args) => {
          publishedAt.push(Date.now());
          await publish(...args);
        });
      }

      await app.record([moneyLoaded()]);

      await vi.waitFor(() => expect(publishedAt).toHaveLength(3), { timeout: 8_000 });
      const [first, second, third] = publishedAt;
      expect(second - first).toBeGreaterThanOrEqual(1_500);
      expect(third - second).toBeGreaterThanOrEqual(1_500);
    });

    it('should let the second relay publish the rows that a stuck relay has not locked, and keep commands fast', async () => {
      const proxy = await stoppedProxy();
      const app = await start({
        amqpUrl: through(proxy),
        relay: { batchSize: 5, pollIntervalMs: 60_000 },
        amqp: { publishTimeoutMs: 5_000 },
      });
      await bindQueue('q.relay.stuck');
      const stuckPublishes = vi.spyOn(app.amqpService, 'publish');
      const events = Array.from({ length: 10 }, () => moneyLoaded());
      await app.record(events);
      await vi.waitFor(() => expect(stuckPublishes).toHaveBeenCalledTimes(5));
      const stuckSince = Date.now();
      const stuckIds = stuckPublishes.mock.calls.map(([, , properties]) => String(properties?.messageId));

      await startSecondRelay(app, { batchSize: 5, pollIntervalMs: 60_000 });

      await messagesIn('q.relay.stuck', 5);
      expect(relayWarnings()).toStrictEqual([]);
      expect(Date.now() - stuckSince).toBeLessThan(5_000);
      expect(idsOf(await app.rows()).toSorted()).toStrictEqual(stuckIds.toSorted());
      expect((await takeAll('q.relay.stuck')).map(messageIdOf).toSorted()).toStrictEqual(
        idsOf(events)
          .filter((id) => !stuckIds.includes(id))
          .toSorted(),
      );
      const command = moneyLoaded();
      const commandStartedAt = Date.now();
      await app.record([command]);
      expect(Date.now() - commandStartedAt).toBeLessThan(500);
      await messagesIn('q.relay.stuck', 1);
      expect(relayWarnings()).toStrictEqual([]);

      await proxy.start();

      await outboxEmptied(app, 5_000);
      expect((await takeAll('q.relay.stuck')).map(messageIdOf).toSorted()).toStrictEqual(
        [...stuckIds, command.eventId].toSorted(),
      );
    });
  });

  describe('stopping', () => {
    it('should finish a batch stuck on the broker before closing, and leave its rows for the next start', async () => {
      const publishTimeoutMs = 2_000;
      const proxy = await stoppedProxy();
      const app = await start({
        amqpUrl: through(proxy),
        relay: { pollIntervalMs: 60_000 },
        amqp: { publishTimeoutMs },
      });
      await bindQueue('q.relay.next-start');
      const publish = vi.spyOn(app.amqpService, 'publish');
      const event = moneyLoaded();
      await app.record([event]);
      await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));

      const closingAt = Date.now();
      await app.close();
      const closedAfter = Date.now() - closingAt;

      expect(closedAfter).toBeGreaterThanOrEqual(publishTimeoutMs - 500);
      expect(closedAfter).toBeLessThan(publishTimeoutMs + 2_000);
      expect(relayWarnings()).toStrictEqual([[expect.stringContaining('timeout'), OutboxRelay.name]]);
      expect(loggedWith(logs.warn, 'publisher is closed')).toBe(false);
      expect(loggedWith(logs.error, 'publisher is closed')).toBe(false);
      await expect(inspector.messageCount('q.relay.next-start')).resolves.toBe(0);

      const next = await start({ relay: { pollIntervalMs: 60_000 } });

      await messagesIn('q.relay.next-start', 1);
      await outboxEmptied(next);
      expect((await takeAll('q.relay.next-start')).map(messageIdOf)).toStrictEqual([event.eventId]);
    });

    it('should not wait for a Postgres that has stopped answering', async () => {
      const proxy = await startProxy(env.DB_HOST, env.DB_PORT);
      const app = await start({
        database: { host: '127.0.0.1', port: proxy.port, driverOptions: databaseLimits(config, Logger) },
        relay: { shutdownTimeoutMs: 500 },
      });
      proxy.freeze();
      await sleep(300);

      const closingAt = Date.now();
      await app.close();

      expect(Date.now() - closingAt).toBeLessThan(2_500);
      expect(logs.warn.mock.calls).toStrictEqual([
        ['The outbox relay did not close within 500 ms; shutting down without it', OutboxRelay.name],
        ['The connection to Postgres did not close within 1000 ms; shutting down without it'],
      ]);
    });
  });

  it('should index the events in the order that the relay takes them', async () => {
    const app = await start({ relay: false });

    await expect(
      app.orm.em
        .getConnection()
        .execute(
          "select indexdef from pg_indexes where schemaname = 'public' and indexname = 'outbox_retry_at_position_index'",
        ),
    ).resolves.toStrictEqual([
      {
        indexdef:
          'CREATE INDEX outbox_retry_at_position_index ON public.outbox USING btree (retry_at NULLS FIRST, "position")',
      },
    ]);
  });
});
