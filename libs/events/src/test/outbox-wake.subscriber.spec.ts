import { ChangeSetType, type EventManager, MikroORM } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { OutboxRelay } from '../lib/outbox/outbox-relay';
import { type FlushArgs, OutboxWakeSubscriber, type TransactionArgs } from '../lib/outbox/outbox-wake.subscriber';
import { OutboxEntity } from '../lib/outbox/outbox.entity';

class AtmEntity {}

interface Change {
  readonly type: ChangeSetType;
  readonly entity: object;
}

describe('OutboxWakeSubscriber', () => {
  const wake = vi.fn<OutboxRelay['wake']>();
  const registerSubscriber = vi.fn<EventManager['registerSubscriber']>();
  let subscriber: OutboxWakeSubscriber;

  const flushOf = (em: object, ...changeSets: Change[]): FlushArgs => ({
    em,
    uow: { getChangeSets: () => changeSets },
  });
  const transactionOf = (em: object): TransactionArgs => ({ em, transaction: {} });
  const savepointOf = (em: object): TransactionArgs => ({ em, transaction: { savepointName: 'trx1' } });
  const outboxRowCreated = (): Change => ({ type: ChangeSetType.CREATE, entity: new OutboxEntity() });

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        OutboxWakeSubscriber,
        { provide: MikroORM, useValue: { em: { getEventManager: () => ({ registerSubscriber }) } } },
        { provide: OutboxRelay, useValue: { wake } },
      ],
    }).compile();
    subscriber = module.get(OutboxWakeSubscriber);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should register itself with the ORM', () => {
    expect(registerSubscriber).toHaveBeenCalledExactlyOnceWith(subscriber);
  });

  it('should wake the relay once the transaction of a flush that created outbox rows commits, not at the flush', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, { type: ChangeSetType.UPDATE, entity: new AtmEntity() }, outboxRowCreated()));
    expect(wake).not.toHaveBeenCalled();

    subscriber.afterTransactionCommit(transactionOf(em));
    expect(wake).toHaveBeenCalledOnce();
  });

  it('should keep the mark of a transaction through its later flushes without outbox rows until it commits', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.onFlush(flushOf(em, { type: ChangeSetType.UPDATE, entity: new AtmEntity() }));
    subscriber.onFlush(flushOf(em));
    subscriber.afterTransactionCommit(transactionOf(em));

    expect(wake).toHaveBeenCalledOnce();
  });

  it('should not wake again when the same entity manager commits without new outbox rows', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.afterTransactionCommit(transactionOf(em));
    subscriber.afterTransactionCommit(transactionOf(em));
    expect(wake).toHaveBeenCalledOnce();

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.afterTransactionCommit(transactionOf(em));
    expect(wake).toHaveBeenCalledTimes(2);
  });

  it('should not wake when another entity manager commits', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.afterTransactionCommit(transactionOf({}));
    expect(wake).not.toHaveBeenCalled();

    subscriber.afterTransactionCommit(transactionOf(em));
    expect(wake).toHaveBeenCalledOnce();
  });

  it('should neither wake nor forget the mark when a savepoint is released, and wake when the transaction commits', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.afterTransactionCommit(savepointOf(em));
    expect(wake).not.toHaveBeenCalled();

    subscriber.afterTransactionCommit(transactionOf(em));
    expect(wake).toHaveBeenCalledOnce();
  });

  it('should forget the outbox rows of a transaction that rolls back', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.afterTransactionRollback(transactionOf(em));
    subscriber.afterTransactionCommit(transactionOf(em));

    expect(wake).not.toHaveBeenCalled();
  });

  it('should keep the mark when another entity manager rolls back', () => {
    const em = {};

    subscriber.onFlush(flushOf(em, outboxRowCreated()));
    subscriber.afterTransactionRollback(transactionOf({}));
    subscriber.afterTransactionCommit(transactionOf(em));

    expect(wake).toHaveBeenCalledOnce();
  });

  it.each<[string, Change[]]>([
    ['no changes', []],
    ['an update of an outbox row', [{ type: ChangeSetType.UPDATE, entity: new OutboxEntity() }]],
    ['an early update of an outbox row', [{ type: ChangeSetType.UPDATE_EARLY, entity: new OutboxEntity() }]],
    ['a deletion of an outbox row', [{ type: ChangeSetType.DELETE, entity: new OutboxEntity() }]],
    ['an early deletion of an outbox row', [{ type: ChangeSetType.DELETE_EARLY, entity: new OutboxEntity() }]],
    ['a creation of another entity', [{ type: ChangeSetType.CREATE, entity: new AtmEntity() }]],
  ])('should not wake when the transaction of a flush with %s commits', (_case, changeSets) => {
    const em = {};

    subscriber.onFlush(flushOf(em, ...changeSets));
    subscriber.afterTransactionCommit(transactionOf(em));

    expect(wake).not.toHaveBeenCalled();
  });

  it('should log a wake that throws instead of failing the transaction that already committed', async () => {
    const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    wake.mockImplementationOnce(() => {
      throw new Error('The relay is gone');
    });
    const em = {};
    subscriber.onFlush(flushOf(em, outboxRowCreated()));

    await expect(
      Promise.resolve().then(() => subscriber.afterTransactionCommit(transactionOf(em))),
    ).resolves.toBeUndefined();
    expect(wake).toHaveBeenCalledOnce();
    expect(logError).toHaveBeenCalledWith(
      'Waking the outbox relay failed: The relay is gone',
      undefined,
      'OutboxWakeSubscriber',
    );
  });
});
