import { ChangeSetType, LockMode, MikroORM } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { trace } from '@opentelemetry/api';
import { LoggerModule } from '@vending-machines/logger';
import type { Mock, MockInstance } from 'vitest';
import { recordSpans } from '../../../../tools/vitest/record-spans';
import { AmqpService } from '../lib/amqp/amqp.service';
import { type Deferred, deferred } from '../lib/amqp/amqp.util';
import { PublishRefusedError } from '../lib/amqp/publish-refused.error';
import { OutboxRelay } from '../lib/outbox/outbox-relay';
import { OUTBOX_RELAY_OPTIONS, type OutboxRelayOptions } from '../lib/outbox/outbox-relay.options';
import { OutboxWakeSubscriber } from '../lib/outbox/outbox-wake.subscriber';
import { OutboxEntity } from '../lib/outbox/outbox.entity';
import { anOutboxRow, FakeOutboxTable } from './support/fake-outbox';

const defaults: OutboxRelayOptions = {
  pollIntervalMs: 1_000,
  batchSize: 100,
  maxRetryDelayMs: 30_000,
  shutdownTimeoutMs: 10_000,
};
const context = 'OutboxRelay';
const connectionLost = 'Connection terminated unexpectedly';
const aRefusal = () => new PublishRefusedError('Publishing event.atm.created failed: message nacked');

describe('OutboxRelay', () => {
  recordSpans();
  let table: FakeOutboxTable;
  let amqpService: { publish: Mock<AmqpService['publish']> };
  let testingModule: TestingModule | undefined;
  let heldPublishes: Deferred<void>[];
  let logInfo: MockInstance<typeof Logger.log>;
  let logWarn: MockInstance<typeof Logger.warn>;
  let logError: MockInstance<typeof Logger.error>;

  const createRelay = async (options: Partial<OutboxRelayOptions> = {}): Promise<OutboxRelay> => {
    testingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        OutboxRelay,
        OutboxWakeSubscriber,
        { provide: OUTBOX_RELAY_OPTIONS, useValue: { ...defaults, ...options } },
        { provide: MikroORM, useValue: table.orm },
        { provide: AmqpService, useValue: amqpService },
      ],
    }).compile();
    // Nest has logged every module it loaded
    logInfo.mockClear();
    return testingModule.get(OutboxRelay);
  };

  const holdPublish = (): Deferred<void> => {
    const publish = deferred();
    heldPublishes.push(publish);
    amqpService.publish.mockReturnValueOnce(publish.promise);
    return publish;
  };

  const refuse = (...positions: number[]): void => {
    const refused = positions.map((position) => anOutboxRow(position).eventId);
    amqpService.publish.mockImplementation(async (_routingKey, _content, properties) => {
      if (properties?.messageId !== undefined && refused.includes(properties.messageId)) {
        throw aRefusal();
      }
    });
  };

  const publishedPositions = (): number[] =>
    amqpService.publish.mock.calls.map(([, , properties]) => Number(properties?.messageId?.slice(-12)));

  const wakeSubscriber = (): OutboxWakeSubscriber => {
    const [subscriber] = table.subscribers;
    if (!(subscriber instanceof OutboxWakeSubscriber)) {
      throw new Error('No wake subscriber is registered');
    }
    return subscriber;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    table = new FakeOutboxTable();
    amqpService = { publish: vi.fn<AmqpService['publish']>(async () => undefined) };
    testingModule = undefined;
    heldPublishes = [];
    logInfo = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    logWarn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    for (const publish of heldPublishes) {
      publish.resolve();
    }
    await testingModule?.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('#onApplicationBootstrap', () => {
    it('should start the first batch at once, without waiting for it', async () => {
      table.insert(1, 2);
      const publish = holdPublish();
      const relay = await createRelay();

      expect(relay.onApplicationBootstrap()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(0);
      expect(table.statements).toStrictEqual(['begin', 'select']);
      expect(amqpService.publish).toHaveBeenCalledTimes(2);
      publish.resolve();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.batchStarts).toStrictEqual([0]);
      expect(table.statements).toStrictEqual(['begin', 'select', 'delete 1, 2', 'commit']);
    });

    it('should publish each event in the trace it was recorded in', async () => {
      const [first] = table.insert(1, 2);
      first.traceContext = { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' };
      const publishedIn: (string | undefined)[] = [];
      amqpService.publish.mockImplementation(async () => {
        publishedIn.push(trace.getActiveSpan()?.spanContext().traceId);
      });
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(publishedIn).toStrictEqual(['0af7651916cd43dd8448eb211c80319c', undefined]);
    });

    it('should be woken when a commit staged events', async () => {
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(600);
      table.insert(1);
      const em = {};

      wakeSubscriber().onFlush({
        em,
        uow: { getChangeSets: () => [{ type: ChangeSetType.CREATE, entity: new OutboxEntity() }] },
      });
      wakeSubscriber().afterTransactionCommit({ em });
      await vi.advanceTimersByTimeAsync(0);

      expect(table.batchStarts).toStrictEqual([0, 600]);
      expect(amqpService.publish).toHaveBeenCalledOnce();
    });

    it('should start one loop when bootstrapped twice', async () => {
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000]);
    });
  });

  describe('batches', () => {
    it('should run each batch in a transaction that logs no SQL, on a fork with a fresh event manager', async () => {
      table.insert(1);
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000, 2_000]);
      expect(table.fork.mock.calls).toStrictEqual([
        [{ freshEventManager: true }],
        [{ freshEventManager: true }],
        [{ freshEventManager: true }],
      ]);
      expect(table.transactional.mock.calls).toStrictEqual([
        [expect.any(Function), { loggerContext: { enabled: false } }],
        [expect.any(Function), { loggerContext: { enabled: false } }],
        [expect.any(Function), { loggerContext: { enabled: false } }],
      ]);
    });

    it('should turn the transaction limit off before the transaction of each batch starts', async () => {
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(table.setSessionContext.mock.calls).toStrictEqual([
        [{ variables: { transaction_timeout: 0 } }],
        [{ variables: { transaction_timeout: 0 } }],
        [{ variables: { transaction_timeout: 0 } }],
      ]);
      const turnedOff = table.setSessionContext.mock.invocationCallOrder;
      const started = table.transactional.mock.invocationCallOrder;
      expect(started.map((order, batch) => turnedOff[batch] < order)).toStrictEqual([true, true, true]);
    });

    it('should publish each row with the routing key, the content and the properties of its message', async () => {
      table.rows.push(
        anOutboxRow(1, {
          eventId: '019b0a6e-7c00-7000-8000-000000000001',
          eventType: 'atm.balance-changed',
          occurredAt: new Date('2026-12-09T10:00:00.750Z'),
          content: '{"balance":"1.00"}',
        }),
        anOutboxRow(2, {
          eventId: '019b0a6e-7c00-7000-8000-000000000002',
          eventType: 'snack-machine.money-inserted',
          occurredAt: new Date('2026-12-09T10:00:01.000Z'),
          content: '{"coins":1}',
        }),
      );
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(amqpService.publish.mock.calls).toStrictEqual([
        [
          'event.atm.balance-changed',
          Buffer.from('{"balance":"1.00"}'),
          { messageId: '019b0a6e-7c00-7000-8000-000000000001', type: 'atm.balance-changed', timestamp: 1_796_810_400 },
        ],
        [
          'event.snack-machine.money-inserted',
          Buffer.from('{"coins":1}'),
          {
            messageId: '019b0a6e-7c00-7000-8000-000000000002',
            type: 'snack-machine.money-inserted',
            timestamp: 1_796_810_401,
          },
        ],
      ]);
    });

    it('should delete the published rows in the batch transaction', async () => {
      table.insert(1, 2, 3);
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.nativeDelete).toHaveBeenCalledExactlyOnceWith(OutboxEntity, { position: { $in: [1n, 2n, 3n] } });
      expect(table.statements).toStrictEqual(['begin', 'select', 'delete 1, 2, 3', 'commit']);
      expect(table.positions).toStrictEqual([]);
    });

    it('should delete only the published rows when a publish is rejected', async () => {
      table.insert(1, 2, 3);
      amqpService.publish
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Publishing event.atm.created failed: timeout'))
        .mockResolvedValueOnce(undefined);
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.statements).toStrictEqual(['begin', 'select', 'delete 1, 3', 'commit']);
      expect(table.positions).toStrictEqual([2n]);
      expect(logWarn).toHaveBeenCalledExactlyOnceWith(
        'Relaying the outbox failed (attempt 1), retrying in 1000 ms: 1 of 3 events were not published: Publishing event.atm.created failed: timeout',
        context,
      );
    });

    it('should delete nothing when every publish is rejected', async () => {
      table.insert(1, 2);
      amqpService.publish.mockRejectedValue(new Error('Publishing event.atm.created failed: timeout'));
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.nativeDelete).not.toHaveBeenCalled();
      expect(table.statements).toStrictEqual(['begin', 'select', 'commit']);
      expect(table.positions).toStrictEqual([1n, 2n]);
      expect(logWarn).toHaveBeenCalledExactlyOnceWith(
        'Relaying the outbox failed (attempt 1), retrying in 1000 ms: 2 of 2 events were not published: Publishing event.atm.created failed: timeout',
        context,
      );
    });

    it('should run full batches back to back, then wait pollIntervalMs', async () => {
      table.insert(1, 2, 3, 4, 5);
      const relay = await createRelay({ batchSize: 2 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(table.batchStarts).toStrictEqual([0, 0, 0, 1_000]);
      expect(table.find).toHaveBeenLastCalledWith(
        OutboxEntity,
        { $or: [{ retryAt: null }, { retryAt: { $lte: new Date(1_000) } }] },
        {
          orderBy: [{ retryAt: 'asc nulls first' }, { position: 'asc' }],
          limit: 2,
          lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE,
        },
      );
      expect(table.nativeDelete.mock.calls).toStrictEqual([
        [OutboxEntity, { position: { $in: [1n, 2n] } }],
        [OutboxEntity, { position: { $in: [3n, 4n] } }],
        [OutboxEntity, { position: { $in: [5n] } }],
      ]);
    });

    it.each([
      { batch: 'an empty', positions: [] },
      { batch: 'a partial', positions: [1] },
    ])('should start the next batch pollIntervalMs after $batch batch', async ({ positions }) => {
      table.insert(...positions);
      const relay = await createRelay({ batchSize: 2 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(999);
      expect(table.batchStarts).toStrictEqual([0]);
      await vi.advanceTimersByTimeAsync(1);

      expect(table.batchStarts).toStrictEqual([0, 1_000]);
    });
  });

  describe('refused events', () => {
    it('should set a refused event aside for maxRetryDelayMs, without backing off', async () => {
      table.insert(1, 2, 3);
      amqpService.publish.mockRejectedValueOnce(aRefusal());
      const relay = await createRelay({ maxRetryDelayMs: 5_000 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      expect(table.statements).toStrictEqual(['begin', 'select', 'delete 2, 3', 'retry 1 at 5000', 'commit']);
      expect(table.nativeUpdate).toHaveBeenCalledExactlyOnceWith(
        OutboxEntity,
        { position: { $in: [1n] } },
        { retryAt: new Date(5_000) },
      );
      await vi.advanceTimersByTimeAsync(4_999);
      expect(table.batchStarts).toStrictEqual([0, 1_000, 2_000, 3_000, 4_000]);
      expect(publishedPositions()).toStrictEqual([1, 2, 3]);
      await vi.advanceTimersByTimeAsync(1);

      expect(publishedPositions()).toStrictEqual([1, 2, 3, 1]);
      expect(table.positions).toStrictEqual([]);
      expect(logInfo).not.toHaveBeenCalled();
    });

    it('should set an event aside again each time it is refused', async () => {
      table.insert(1);
      refuse(1);
      const relay = await createRelay({ maxRetryDelayMs: 5_000 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(table.statements.filter((statement) => statement.startsWith('retry'))).toStrictEqual([
        'retry 1 at 5000',
        'retry 1 at 10000',
        'retry 1 at 15000',
      ]);
      expect(table.positions).toStrictEqual([1n]);
    });

    it('should publish the events behind more refused ones than a batch holds at once', async () => {
      table.insert(1, 2, 3, 4, 5, 6);
      refuse(1, 2, 3, 4, 5);
      const relay = await createRelay({ batchSize: 2 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.batchStarts).toStrictEqual([0, 0, 0, 0]);
      expect(publishedPositions()).toStrictEqual([1, 2, 3, 4, 5, 6]);
      expect(table.positions).toStrictEqual([1n, 2n, 3n, 4n, 5n]);
    });

    it('should publish a new event before refused ones that are due, and those in the order they became due', async () => {
      const [first, second] = table.insert(1, 2, 3);
      first.retryAt = new Date(0);
      second.retryAt = new Date(-1);
      const relay = await createRelay({ batchSize: 1 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(publishedPositions()).toStrictEqual([3, 2, 1]);
    });

    it('should publish a new event at once when woken while a refused one waits', async () => {
      table.insert(1);
      refuse(1);
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(300);
      table.insert(2);

      relay.wake();
      await vi.advanceTimersByTimeAsync(0);

      expect(publishedPositions()).toStrictEqual([1, 2]);
      expect(table.batchStarts).toStrictEqual([0, 300]);
    });

    it('should settle each event by its own result when a batch has confirmed, refused and failed ones', async () => {
      table.insert(1, 2, 3, 4);
      amqpService.publish
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(aRefusal())
        .mockRejectedValueOnce(new Error('Publishing event.atm.created failed: timeout'))
        .mockResolvedValueOnce(undefined);
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.statements).toStrictEqual(['begin', 'select', 'delete 1, 4', 'retry 2 at 30000', 'commit']);
      expect(table.rows.map(({ position, retryAt }) => [position, retryAt])).toStrictEqual([
        [2n, new Date(30_000)],
        [3n, null],
      ]);
      expect(logWarn.mock.calls).toStrictEqual([
        [
          'The broker refused 1 of 4 events, retrying them in 30000 ms: Publishing event.atm.created failed: message nacked',
          context,
        ],
        [
          'Relaying the outbox failed (attempt 1), retrying in 1000 ms: 1 of 4 events were not published: Publishing event.atm.created failed: timeout',
          context,
        ],
      ]);
    });

    it.each(['timeout', 'channel closed', 'the publisher is not open'])(
      'should back off and set no event aside when publishing fails with "%s"',
      async (reason) => {
        table.insert(1, 2);
        amqpService.publish.mockRejectedValue(new Error(`Publishing event.atm.created failed: ${reason}`));
        const relay = await createRelay();

        relay.onApplicationBootstrap();
        await vi.advanceTimersByTimeAsync(3_000);

        expect(table.batchStarts).toStrictEqual([0, 1_000, 3_000]);
        expect(table.nativeUpdate).not.toHaveBeenCalled();
        expect(table.rows.map(({ retryAt }) => retryAt)).toStrictEqual([null, null]);
        expect(logWarn).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/^Relaying the outbox failed \(attempt 1\)/),
          context,
        );
      },
    );

    it('should roll the batch back and retry it when setting an event aside fails', async () => {
      table.insert(1, 2);
      amqpService.publish.mockRejectedValueOnce(aRefusal());
      table.nativeUpdate.mockRejectedValueOnce(new Error(connectionLost));
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      expect(table.statements).toStrictEqual(['begin', 'select', 'delete 2', 'rollback']);
      expect(logWarn).toHaveBeenCalledExactlyOnceWith(
        `Relaying the outbox failed (attempt 1), retrying in 1000 ms: ${connectionLost}`,
        context,
      );
      await vi.advanceTimersByTimeAsync(1_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000]);
      expect(table.positions).toStrictEqual([]);
      expect(logInfo).toHaveBeenCalledExactlyOnceWith(
        'Relaying the outbox works again after 1 failed attempt',
        context,
      );
    });

    it('should warn about the first refusal at once, and about later ones at most every 5 minutes', async () => {
      table.insert(1, 2);
      refuse(1, 2);
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(logWarn).toHaveBeenCalledExactlyOnceWith(
        'The broker refused 2 of 2 events, retrying them in 30000 ms: Publishing event.atm.created failed: message nacked',
        context,
      );
      await vi.advanceTimersByTimeAsync(60_000);

      expect(logWarn).toHaveBeenCalledTimes(2);
      expect(publishedPositions().length).toBeGreaterThan(20);
    });

    it('should count a batch with nothing but refused events as working again after a failed one', async () => {
      table.insert(1);
      amqpService.publish
        .mockRejectedValueOnce(new Error('Publishing event.atm.created failed: timeout'))
        .mockRejectedValueOnce(aRefusal());
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000, 2_000]);
      expect(logInfo).toHaveBeenCalledExactlyOnceWith(
        'Relaying the outbox works again after 1 failed attempt',
        context,
      );
    });
  });

  describe('#wake', () => {
    it('should end the idle wait at once, then wait a full pollIntervalMs after the batch it started', async () => {
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(600);
      table.insert(1);

      relay.wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(table.batchStarts).toStrictEqual([0, 600]);
      expect(amqpService.publish).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(999);
      expect(table.batchStarts).toStrictEqual([0, 600]);
      await vi.advanceTimersByTimeAsync(1);

      expect(table.batchStarts).toStrictEqual([0, 600, 1_600]);
    });

    it('should run another batch right after the running one when woken during it, even a partial one', async () => {
      table.insert(1);
      const publish = holdPublish();
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(300);
      table.insert(2);

      relay.wake();
      publish.resolve();
      await vi.advanceTimersByTimeAsync(0);

      expect(table.batchStarts).toStrictEqual([0, 300]);
      expect(amqpService.publish).toHaveBeenCalledTimes(2);
      expect(table.positions).toStrictEqual([]);
    });

    it('should run no batch when woken after a stop', async () => {
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      await relay.beforeApplicationShutdown();
      table.insert(1);

      relay.wake();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(table.batchStarts).toStrictEqual([0]);
      expect(amqpService.publish).not.toHaveBeenCalled();
    });
  });

  describe('failures', () => {
    it.each<{ failure: string; arrange: () => void; reason: string }>([
      {
        failure: 'forking the entity manager throws',
        arrange: () => {
          table.fork.mockImplementationOnce(() => {
            throw new Error('The ORM is not connected');
          });
        },
        reason: 'The ORM is not connected',
      },
      {
        failure: 'turning the transaction limit off throws',
        arrange: () => {
          table.setSessionContext.mockImplementationOnce(() => {
            throw new Error('Cannot set a database session context inside an active transaction');
          });
        },
        reason: 'Cannot set a database session context inside an active transaction',
      },
      {
        failure: 'the transaction rejects',
        arrange: () => {
          table.transactional.mockRejectedValueOnce(new Error(connectionLost));
        },
        reason: connectionLost,
      },
      {
        failure: 'the select rejects',
        arrange: () => {
          table.find.mockRejectedValueOnce(new Error('canceling statement due to statement timeout'));
        },
        reason: 'canceling statement due to statement timeout',
      },
      {
        failure: 'the delete rejects',
        arrange: () => {
          table.nativeDelete.mockRejectedValueOnce(new Error(connectionLost));
        },
        reason: connectionLost,
      },
      {
        failure: 'publishing throws synchronously',
        arrange: () => {
          amqpService.publish.mockImplementationOnce(() => {
            throw new Error('the publisher is not open');
          });
        },
        reason: '1 of 1 events were not published: the publisher is not open',
      },
    ])('should go on with the next batch and still stop when $failure', async ({ arrange, reason }) => {
      table.insert(1);
      arrange();
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      expect(logWarn).toHaveBeenCalledExactlyOnceWith(
        `Relaying the outbox failed (attempt 1), retrying in 1000 ms: ${reason}`,
        context,
      );
      expect(table.positions).toStrictEqual([1n]);
      await vi.advanceTimersByTimeAsync(1_000);

      expect(table.positions).toStrictEqual([]);
      expect(logInfo).toHaveBeenCalledExactlyOnceWith(
        'Relaying the outbox works again after 1 failed attempt',
        context,
      );
      await expect(relay.beforeApplicationShutdown()).resolves.toBeUndefined();
      expect(logError).not.toHaveBeenCalled();
    });

    it('should wait pollIntervalMs × 1, 2, 4 … capped at maxRetryDelayMs after consecutive failed batches', async () => {
      table.find.mockRejectedValue(new Error(connectionLost));
      const relay = await createRelay({ maxRetryDelayMs: 5_000 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(17_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000, 3_000, 7_000, 12_000, 17_000]);
    });

    it('should not shorten a backoff when woken', async () => {
      table.find.mockRejectedValueOnce(new Error(connectionLost)).mockRejectedValueOnce(new Error(connectionLost));
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(1_000);

      relay.wake();
      await vi.advanceTimersByTimeAsync(1_000);
      relay.wake();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000, 3_000]);
    });

    it('should start the backoff again from pollIntervalMs after a clean batch', async () => {
      table.find
        .mockRejectedValueOnce(new Error(connectionLost))
        .mockRejectedValueOnce(new Error(connectionLost))
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error(connectionLost));
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(5_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000, 3_000, 4_000, 5_000]);
    });

    it('should warn on the first and the tenth failed attempt only, with the attempt and the reason', async () => {
      table.find.mockRejectedValue(new Error(connectionLost));
      const relay = await createRelay({ maxRetryDelayMs: 4_000 });

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(35_000);

      expect(table.batchStarts).toHaveLength(11);
      expect(logWarn.mock.calls).toStrictEqual([
        [`Relaying the outbox failed (attempt 1), retrying in 1000 ms: ${connectionLost}`, context],
        [`Relaying the outbox failed (attempt 10), retrying in 4000 ms: ${connectionLost}`, context],
      ]);
    });

    it('should log once that relaying works again after the failed attempts', async () => {
      table.find
        .mockRejectedValueOnce(new Error(connectionLost))
        .mockRejectedValueOnce(new Error(connectionLost))
        .mockRejectedValueOnce(new Error(connectionLost));
      const relay = await createRelay();

      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(table.batchStarts).toStrictEqual([0, 1_000, 3_000, 7_000, 8_000, 9_000, 10_000]);
      expect(logInfo.mock.calls).toStrictEqual([['Relaying the outbox works again after 3 failed attempts', context]]);
    });

    it('should log nothing for clean and idle batches', async () => {
      table.insert(1, 2);
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(1_500);
      table.insert(3);

      relay.wake();
      await vi.advanceTimersByTimeAsync(5_000);

      expect(amqpService.publish).toHaveBeenCalledTimes(3);
      expect(logInfo).not.toHaveBeenCalled();
      expect(logWarn).not.toHaveBeenCalled();
      expect(logError).not.toHaveBeenCalled();
    });
  });

  describe('#beforeApplicationShutdown', () => {
    it.each<{ wait: string; arrange: () => void }>([
      { wait: 'the idle wait', arrange: () => undefined },
      {
        wait: 'a backoff',
        arrange: () => {
          table.find.mockRejectedValue(new Error(connectionLost));
        },
      },
    ])('should end $wait at once', async ({ arrange }) => {
      arrange();
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      let stopped = false;

      const stopping = relay.beforeApplicationShutdown().then(() => {
        stopped = true;
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(stopped).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      expect(table.batchStarts).toStrictEqual([0]);
      await stopping;
    });

    it.each<{
      batch: string;
      positions: number[];
      settle: (publish: Deferred<void>) => void;
      deleted: string;
      left: bigint[];
    }>([
      {
        batch: 'a full',
        positions: [1, 2, 3],
        settle: (publish) => publish.resolve(),
        deleted: 'delete 1, 2',
        left: [3n],
      },
      {
        batch: 'a partial',
        positions: [1],
        settle: (publish) => publish.resolve(),
        deleted: 'delete 1',
        left: [],
      },
      {
        batch: 'a failed',
        positions: [1, 2],
        settle: (publish) => publish.reject(new Error('Publishing event.atm.created failed: timeout')),
        deleted: 'delete 2',
        left: [1n],
      },
    ])(
      'should wait for $batch running batch, which still deletes its published rows, and start no other batch',
      async ({ positions, settle, deleted, left }) => {
        table.insert(...positions);
        const publish = holdPublish();
        const relay = await createRelay({ batchSize: 2 });
        relay.onApplicationBootstrap();
        await vi.advanceTimersByTimeAsync(0);
        let stopped = false;

        const stopping = relay.beforeApplicationShutdown().then(() => {
          stopped = true;
        });
        await vi.advanceTimersByTimeAsync(9_999);
        expect(stopped).toBe(false);
        expect(table.statements).toStrictEqual(['begin', 'select']);
        settle(publish);
        await vi.advanceTimersByTimeAsync(0);

        expect(stopped).toBe(true);
        expect(table.statements).toStrictEqual(['begin', 'select', deleted, 'commit']);
        expect(table.positions).toStrictEqual(left);
        expect(table.batchStarts).toStrictEqual([0]);
        expect(vi.getTimerCount()).toBe(0);
        await stopping;
      },
    );

    it('should stop without a batch that still runs after shutdownTimeoutMs', async () => {
      const find = deferred<OutboxEntity[]>();
      table.find.mockReturnValueOnce(find.promise);
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      let stopped = false;

      const stopping = relay.beforeApplicationShutdown().then(() => {
        stopped = true;
      });
      await vi.advanceTimersByTimeAsync(9_999);
      expect(stopped).toBe(false);
      expect(logWarn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(stopped).toBe(true);
      expect(logWarn.mock.calls).toStrictEqual([
        ['The outbox relay did not close within 10000 ms; shutting down without it', context],
      ]);
      await stopping;
      find.resolve([]);
    });

    it('should resolve a second stop without running a batch', async () => {
      const relay = await createRelay();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(0);
      await relay.beforeApplicationShutdown();

      await expect(relay.beforeApplicationShutdown()).resolves.toBeUndefined();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(table.batchStarts).toStrictEqual([0]);
    });

    it('should resolve before bootstrap, and leave a later bootstrap without effect', async () => {
      table.insert(1);
      const relay = await createRelay();

      await expect(relay.beforeApplicationShutdown()).resolves.toBeUndefined();
      relay.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(table.batchStarts).toStrictEqual([]);
      expect(amqpService.publish).not.toHaveBeenCalled();
    });
  });
});
