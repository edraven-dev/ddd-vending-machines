import { EntityManager } from '@mikro-orm/core';
import { Test } from '@nestjs/testing';
import { trace } from '@opentelemetry/api';
import { Id } from '@vending-machines/shared';
import { recordSpans } from '../../../../tools/vitest/record-spans';
import { MoneyLoadedEvent, MoneyTakenEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { MikroOrmOutbox } from '../lib/outbox/mikro-orm-outbox';
import { type OutboxRecord, toOutboxRecord } from '../lib/outbox/outbox-message';
import { OutboxEntity } from '../lib/outbox/outbox.entity';

class PlainEvent {}

describe('MikroOrmOutbox', () => {
  recordSpans();
  const entityManager = {
    create: vi.fn<(entityName: typeof OutboxEntity, data: OutboxRecord, options: { persist: boolean }) => void>(),
  };
  let outbox: MikroOrmOutbox;

  const aMoneyTakenEvent = () =>
    new MoneyTakenEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
    });

  const aMoneyLoadedEvent = () =>
    new MoneyLoadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [MikroOrmOutbox, { provide: EntityManager, useValue: entityManager }],
    }).compile();

    outbox = module.get(MikroOrmOutbox);
  });

  describe('#persist', () => {
    it('should only create a persisted outbox row for each event, in order, on the injected entity manager', () => {
      const moneyTaken = aMoneyTakenEvent();
      const moneyLoaded = aMoneyLoadedEvent();

      outbox.persist([moneyTaken, moneyLoaded]);

      expect(entityManager.create.mock.calls).toStrictEqual([
        [OutboxEntity, { ...toOutboxRecord(moneyTaken), traceContext: {} }, { persist: true }],
        [OutboxEntity, { ...toOutboxRecord(moneyLoaded), traceContext: {} }, { persist: true }],
      ]);
    });

    it('should keep the trace that the events belong to', () => {
      const { traceId, spanId } = trace.getTracer('spec').startActiveSpan('request', (span) => {
        outbox.persist([aMoneyLoadedEvent()]);
        return span.spanContext();
      });

      expect(entityManager.create.mock.calls).toMatchObject([
        [OutboxEntity, { traceContext: { traceparent: `00-${traceId}-${spanId}-01` } }, { persist: true }],
      ]);
    });

    it('should stage nothing for an aggregate without events', () => {
      outbox.persist([]);

      expect(entityManager.create).not.toHaveBeenCalled();
    });

    it.each([
      ['a plain object', {}, 'Object is not a domain event'],
      ['an instance of another class', new PlainEvent(), 'PlainEvent is not a domain event'],
    ])('should refuse %s after a domain event and stage neither of them', (_case, value, message) => {
      expect(() => outbox.persist([aMoneyTakenEvent(), value])).toThrow(message);
      expect(entityManager.create).not.toHaveBeenCalled();
    });
  });
});
