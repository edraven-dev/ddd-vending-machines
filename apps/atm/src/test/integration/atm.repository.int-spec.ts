import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { DomainEvent, EventType } from '@vending-machines/events';
import { Outbox, OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id, Money } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { atmEnv } from '../../config/atm.env';
import type { Atm } from '../../domain/atm';
import { AtmFactory } from '../../domain/atm.factory';
import { AtmRepository } from '../../domain/atm.repository';
import AtmEntity from '../../infrastructure/persistence/atm.entity';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

describe('MikroOrmAtmRepository against PostgreSQL', () => {
  let module: TestingModule;
  let orm: MikroORM;
  let repository: AtmRepository;
  let outbox: Outbox;

  const inContext = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const aCreatedAtm = (): Atm => {
    const atm = new AtmFactory().create(Id.generate());
    atm.loadMoney(Money.Dollar);
    return atm;
  };

  const storedAtm = async ({ id }: Atm): Promise<Atm> => {
    const atm = await inContext(async () => repository.findOne(id));
    assert(atm, 'the atm should be stored');
    return atm;
  };

  const atmExists = async (atm: Atm): Promise<boolean> =>
    (await orm.em.fork().count(AtmEntity, { id: atm.id.value })) > 0;

  const outboxRecords = async () =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(
      ({ eventId, eventType, occurredAt, content }) => ({ eventId, eventType, occurredAt, content }),
    );

  const recordOf = (event: unknown) => {
    assert(event instanceof DomainEvent, 'the atm should hold domain events');
    return {
      eventId: event.eventId,
      eventType: event.eventType,
      occurredAt: event.timestamp,
      content: EJSON.stringify(event),
    };
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv), LoggerModule, DatabaseModule],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<AtmRepository>(AtmRepository);
    outbox = module.get<Outbox>(Outbox);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should create the outbox table when the database module boots', async () => {
    await expect(orm.em.fork().count(OutboxEntity)).resolves.toBe(0);
  });

  it('should give a new atm the next number, which stays the same when the atm is saved again', async () => {
    const [first, second] = [aCreatedAtm(), aCreatedAtm()];
    await inContext(async () => repository.add(first));
    await inContext(async () => repository.add(second));
    const { number } = await storedAtm(first);

    await inContext(async () => {
      const atm = await repository.findOne(first.id);
      assert(atm, 'the first atm should be stored');
      atm.loadMoney(Money.Dollar);
      await repository.save(atm);
    });

    await expect(storedAtm(first)).resolves.toMatchObject({
      number,
      moneyInside: Money.add(Money.Dollar, Money.Dollar),
    });
    await expect(storedAtm(second)).resolves.toMatchObject({ number: number + 1 });
  });

  it('should write the atm together with one outbox row per event when saving it', async () => {
    const atm = aCreatedAtm();
    const events = [...atm.getUncommittedEvents()];

    await inContext(async () => repository.save(atm));

    await expect(atmExists(atm)).resolves.toBe(true);
    const records = await outboxRecords();
    expect(records.map(({ eventType }) => eventType)).toEqual([EventType.AtmCreated, EventType.MoneyLoaded]);
    expect(records).toEqual(events.map(recordOf));
  });

  it('should write each event once when the atm is saved twice', async () => {
    const atm = aCreatedAtm();
    const events = [...atm.getUncommittedEvents()];

    await inContext(async () => repository.save(atm));
    await inContext(async () => repository.save(atm));

    await expect(outboxRecords()).resolves.toEqual(events.map(recordOf));
  });

  it('should delete the atm and write its atm.deleted row together', async () => {
    const atm = aCreatedAtm();
    await inContext(async () => repository.save(atm));
    const saved = await outboxRecords();

    const deleted = await inContext(async () => {
      const found = await repository.findOne(atm.id);
      assert(found, 'the atm should exist');
      found.delete();
      const events = [...found.getUncommittedEvents()];
      await repository.delete(found);
      return events;
    });

    await expect(atmExists(atm)).resolves.toBe(false);
    const records = await outboxRecords();
    expect(records.map(({ eventType }) => eventType)).toEqual([
      EventType.AtmCreated,
      EventType.MoneyLoaded,
      EventType.AtmDeleted,
    ]);
    expect(records).toEqual([...saved, ...deleted.map(recordOf)]);
  });

  it('should keep the atm and write nothing when its atm.deleted row cannot be written', async () => {
    const atm = aCreatedAtm();
    await inContext(async () => repository.save(atm));
    atm.delete();
    const deleted = [...atm.getUncommittedEvents()];
    await inContext(async () => {
      outbox.persist(deleted);
      await orm.em.flush();
    });
    const before = await outboxRecords();

    await expect(inContext(async () => repository.delete(atm))).rejects.toThrow('outbox_event_id_unique');

    await expect(atmExists(atm)).resolves.toBe(true);
    await expect(outboxRecords()).resolves.toEqual(before);
    expect(atm.getUncommittedEvents()).toEqual(deleted);
  });
});
