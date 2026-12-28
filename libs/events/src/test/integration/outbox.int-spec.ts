import { EntityManager } from '@mikro-orm/core';
import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { MoneyLoadedEvent } from '../../event-declarations';
import { AggregateType } from '../../lib/aggregate-type';
import { assertEventsExchange } from '../../lib/amqp/amqp.topology';
import { deferred } from '../../lib/amqp/amqp.util';
import { EXCHANGE_NAME } from '../../lib/amqp/constants';
import { EventType } from '../../lib/event-type';
import { OutboxEntity } from '../../lib/outbox/outbox.entity';
import { Inspector, TestVhost } from './support/broker';
import {
  type OutboxApp,
  type OutboxAppOptions,
  resetDatabase,
  startOutboxApp,
  TestRecordEntity,
} from './support/outbox-app';
import { loggedWith, type Logs, muteLogs, sleep } from './support/service';

describe('Staging events in the outbox', () => {
  const vhost = new TestVhost('events-int-outbox');
  const queues: string[] = [];
  let inspector: Inspector;
  let app: OutboxApp | undefined;
  let logs: Logs;

  const start = async (options: Partial<OutboxAppOptions> = {}): Promise<OutboxApp> => {
    app = await startOutboxApp({ amqpUrl: vhost.url(), ...options });
    return app;
  };

  const bindQueue = async (queue: string): Promise<void> => {
    queues.push(queue);
    await inspector.run(async (channel) => {
      await assertEventsExchange(channel);
      await channel.assertQueue(queue, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
      await channel.bindQueue(queue, EXCHANGE_NAME, `event.${EventType.MoneyLoaded}`);
    });
  };

  const messagesIn = (queue: string, count: number, timeout = 2_000) =>
    vi.waitFor(async () => expect(await inspector.messageCount(queue)).toBe(count), { timeout });

  const pendingRows = (running: OutboxApp) => running.orm.em.fork().count(OutboxEntity);

  const records = (running: OutboxApp) => running.orm.em.fork().count(TestRecordEntity);

  const moneyLoaded = () =>
    new MoneyLoadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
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
    await app?.close();
    app = undefined;
    for (const queue of queues.splice(0)) {
      await inspector.deleteQueue(queue);
    }
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await inspector.close();
    await vhost.delete();
  });

  describe('writing', () => {
    it('should write no outbox row when the flush fails on the aggregate', async () => {
      const running = await start({ relay: false });
      const recordId = randomUUIDv7();
      const saved = moneyLoaded();
      await running.record([saved], recordId);

      await expect(running.record([moneyLoaded()], recordId)).rejects.toThrow(/outbox_test_record_pkey/);

      expect((await running.rows()).map(({ eventId }) => eventId)).toStrictEqual([saved.eventId]);
    });

    it('should write no aggregate row when the flush fails on the outbox', async () => {
      const running = await start({ relay: false });
      const event = moneyLoaded();
      await running.record([event]);

      await expect(running.record([event])).rejects.toThrow(/outbox_event_id_unique/);

      expect(await records(running)).toBe(1);
      expect((await running.rows()).map(({ eventId }) => eventId)).toStrictEqual([event.eventId]);
    });

    it('should fail on the unique event id and write nothing when one event is staged twice in a flush', async () => {
      const running = await start({ relay: false });
      const event = moneyLoaded();

      await expect(running.record([event, event])).rejects.toThrow(/outbox_event_id_unique/);

      expect(await running.rows()).toStrictEqual([]);
      expect(await records(running)).toBe(0);
    });

    it('should refuse to stage events outside a request context or transaction', async () => {
      const running = await start({ relay: false });

      expect(() => running.outbox.persist([moneyLoaded()])).toThrow(
        'Using global EntityManager instance methods for context specific actions is disallowed',
      );

      expect(await running.rows()).toStrictEqual([]);
    });

    it('should store the id, type, time and extended JSON of the event', async () => {
      const running = await start({ relay: false });
      const event = moneyLoaded();

      await running.record([event]);

      const rows = await running.rows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        eventId: event.eventId,
        eventType: event.eventType,
        occurredAt: event.timestamp,
        content: EJSON.stringify(event),
      });
      expect(typeof rows[0].position).toBe('bigint');
    });
  });

  describe('waking the relay', () => {
    it('should publish the events of a bare flush within 2 s, long before the next poll', async () => {
      const running = await start({ relay: { pollIntervalMs: 60_000 } });
      await bindQueue('q.outbox.bare-flush');
      const event = moneyLoaded();

      await running.record([event]);

      await messagesIn('q.outbox.bare-flush', 1);
      const message = await inspector.get('q.outbox.bare-flush');
      expect(message && message.properties.messageId).toBe(event.eventId);
    });

    it('should publish the events of an explicit transaction within 2 s of its commit', async () => {
      const running = await start({ relay: { pollIntervalMs: 60_000 } });
      await bindQueue('q.outbox.transaction');
      const event = moneyLoaded();

      await running.orm.em.transactional(async (em) => {
        em.create(TestRecordEntity, { id: randomUUIDv7() }, { persist: true });
        running.outbox.persist([event]);
        await em.flush();
      });

      await messagesIn('q.outbox.transaction', 1);
      const message = await inspector.get('q.outbox.transaction');
      expect(message && message.properties.messageId).toBe(event.eventId);
    });

    it('should not wake the relay before the commit of a transaction that stays open after its flush', async () => {
      const running = await start({ relay: { pollIntervalMs: 60_000 } });
      await bindQueue('q.outbox.held-open');
      const flushed = deferred();
      const release = deferred();

      const committing = running.orm.em.transactional(async (em) => {
        em.create(TestRecordEntity, { id: randomUUIDv7() }, { persist: true });
        running.outbox.persist([moneyLoaded()]);
        await em.flush();
        flushed.resolve();
        await release.promise;
      });
      await flushed.promise;
      await sleep(300);

      expect(await running.rows()).toStrictEqual([]);
      await expect(inspector.messageCount('q.outbox.held-open')).resolves.toBe(0);
      release.resolve();
      await committing;
      await messagesIn('q.outbox.held-open', 1);
    });

    it('should publish the events of a nested transaction through the poll', async () => {
      const running = await start({ relay: { pollIntervalMs: 500 } });
      await bindQueue('q.outbox.nested');
      const event = moneyLoaded();

      await running.orm.em.transactional(async (em) => {
        em.create(TestRecordEntity, { id: randomUUIDv7() }, { persist: true });
        await em.flush();
        await em.transactional(async (nested) => {
          running.outbox.persist([event]);
          await nested.flush();
        });
      });

      await messagesIn('q.outbox.nested', 1, 3_000);
      const message = await inspector.get('q.outbox.nested');
      expect(message && message.properties.messageId).toBe(event.eventId);
    });

    it('should publish nothing for a rolled-back transaction and still publish the next command at once', async () => {
      const running = await start({ relay: { pollIntervalMs: 60_000 } });
      await bindQueue('q.outbox.rollback');
      const next = moneyLoaded();

      await expect(
        running.orm.em.transactional(async (em) => {
          em.create(TestRecordEntity, { id: randomUUIDv7() }, { persist: true });
          running.outbox.persist([moneyLoaded()]);
          await em.flush();
          throw new Error('the command failed');
        }),
      ).rejects.toThrow('the command failed');
      expect(await running.rows()).toStrictEqual([]);
      await running.record([next]);

      await messagesIn('q.outbox.rollback', 1);
      await vi.waitFor(async () => expect(await pendingRows(running)).toBe(0));
      const message = await inspector.get('q.outbox.rollback');
      expect(message && message.properties.messageId).toBe(next.eventId);
      await expect(inspector.messageCount('q.outbox.rollback')).resolves.toBe(0);
    });

    it('should commit a command whose wake throws and publish its event through the poll', async () => {
      const running = await start({ relay: { pollIntervalMs: 500 } });
      assert(running.relay, 'the app should run a relay');
      const wake = vi.spyOn(running.relay, 'wake').mockImplementation(() => {
        throw new Error('the relay is gone');
      });
      await bindQueue('q.outbox.wake-throws');
      const event = moneyLoaded();
      const recordId = randomUUIDv7();

      await expect(running.record([event], recordId)).resolves.toBeUndefined();

      expect(wake).toHaveBeenCalledTimes(1);
      expect(loggedWith(logs.error, 'Waking the outbox relay failed: the relay is gone')).toBe(true);
      expect(await running.orm.em.fork().count(TestRecordEntity, { id: recordId })).toBe(1);
      await messagesIn('q.outbox.wake-throws', 1, 3_000);
      const message = await inspector.get('q.outbox.wake-throws');
      expect(message && message.properties.messageId).toBe(event.eventId);
    });

    it('should not wake the relay with its own batch', async () => {
      const running = await start({ relay: { pollIntervalMs: 60_000 } });
      await bindQueue('q.outbox.no-self-wake');
      const find = vi.spyOn(EntityManager.prototype, 'find');
      const outboxFinds = () => find.mock.calls.filter(([entityName]) => entityName === OutboxEntity).length;

      await running.record([moneyLoaded()]);
      await messagesIn('q.outbox.no-self-wake', 1);
      await vi.waitFor(async () => expect(await pendingRows(running)).toBe(0));
      const findsAfterTheDrain = outboxFinds();
      await sleep(1_000);

      expect(findsAfterTheDrain).toBeGreaterThan(0);
      expect(outboxFinds()).toBe(findsAfterTheDrain);
    });
  });
});
