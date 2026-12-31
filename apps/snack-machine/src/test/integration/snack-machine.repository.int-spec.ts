import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { DomainEvent, EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { snackMachineEnv } from '../../config/snack-machine.env';
import { Snack } from '../../domain/snack';
import { SnackMachine } from '../../domain/snack-machine';
import { SnackMachineFactory } from '../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { SnackPile } from '../../domain/snack-pile';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import SlotEntity from '../../infrastructure/persistence/slot.entity';
import SnackMachineEntity from '../../infrastructure/persistence/snack-machine.entity';
import SnackEntity from '../../infrastructure/persistence/snack.entity';

interface StagedRecord {
  readonly eventId: string;
  readonly eventType: string;
}

const toRecord = ({ eventId, eventType }: StagedRecord): StagedRecord => ({ eventId, eventType });

const domainEventsOf = (snackMachine: SnackMachine) =>
  snackMachine.getUncommittedEvents().filter((event) => event instanceof DomainEvent);

const aNewSnackMachine = (): SnackMachine => {
  const snackMachine = new SnackMachineFactory().create(Id.generate());
  snackMachine.loadSnacks(1, new SnackPile(Snack.Chocolate, 10, new Currency('5.00')));
  snackMachine.loadSnacks(2, new SnackPile(Snack.Soda, 10, new Currency('2.50')));
  snackMachine.loadSnacks(3, new SnackPile(Snack.Gum, 10, new Currency('1.00')));
  snackMachine.loadMoney(new Money(10, 10, 10, 10, 10, 10));
  return snackMachine;
};

describe('MikroOrmSnackMachineRepository against PostgreSQL', () => {
  let module: TestingModule;
  let orm: MikroORM;
  let repository: SnackMachineRepository;

  const inContext = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const storedSnackMachine = async ({ id }: SnackMachine): Promise<SnackMachine> => {
    const snackMachine = await inContext(async () => repository.findOne(id));
    assert(snackMachine, 'the snack machine should be stored');
    return snackMachine;
  };

  const outboxRecords = async (): Promise<StagedRecord[]> =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(toRecord);

  const countOf = async (snackMachine: SnackMachine) => ({
    snackMachines: await orm.em.fork().count(SnackMachineEntity, { id: snackMachine.id.value }),
    slots: await orm.em.fork().count(SlotEntity, { snackMachine: snackMachine.id.value }),
    snacks: await orm.em.fork().count(SnackEntity, {}),
  });

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(snackMachineEnv), LoggerModule, DatabaseModule],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<SnackMachineRepository>(SnackMachineRepository);
  });

  beforeEach(async () => {
    await orm.schema.clear();
    await orm.em.fork().insertMany(
      SnackEntity,
      [Snack.Chocolate, Snack.Soda, Snack.Gum].map(({ id, name }) => ({ id: id.value, name })),
    );
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should save a new snack machine together with its events in the outbox', async () => {
    const snackMachine = aNewSnackMachine();
    const events = domainEventsOf(snackMachine);

    await inContext(async () => repository.save(snackMachine));

    const saved = await inContext(async () => repository.findOne(snackMachine.id));
    assert(saved, 'the snack machine should exist');
    expect(saved.moneyInside).toEqual(new Money(10, 10, 10, 10, 10, 10));
    expect(saved.slots.map(({ position, snackPile }) => [position, snackPile.snack, snackPile.quantity])).toEqual([
      [1, Snack.Chocolate, 10],
      [2, Snack.Soda, 10],
      [3, Snack.Gum, 10],
    ]);
    const records = await outboxRecords();
    expect(records).toEqual(events.map(toRecord));
    expect(records.map(({ eventType }) => eventType)).toEqual([
      EventType.SnackMachineCreated,
      EventType.SnacksLoaded,
      EventType.SnacksLoaded,
      EventType.SnacksLoaded,
      EventType.MoneyLoaded,
    ]);
    expect(snackMachine.getUncommittedEvents()).toHaveLength(0);
  });

  it('should give a new snack machine the next number, which stays the same when it is saved again', async () => {
    const [first, second] = [aNewSnackMachine(), aNewSnackMachine()];
    await inContext(async () => repository.add(first));
    await inContext(async () => repository.add(second));
    const { number } = await storedSnackMachine(first);

    await inContext(async () => {
      const snackMachine = await repository.findOne(first.id);
      assert(snackMachine, 'the first snack machine should be stored');
      snackMachine.insertMoney(Money.Dollar);
      await repository.save(snackMachine);
    });

    await expect(storedSnackMachine(first)).resolves.toMatchObject({ number, moneyInTransaction: new Currency(1) });
    await expect(storedSnackMachine(second)).resolves.toMatchObject({ number: number + 1 });
  });

  it('should write each event once when the same snack machine is saved again', async () => {
    const snackMachine = aNewSnackMachine();
    const created = domainEventsOf(snackMachine);

    const inserted = await inContext(async () => {
      await repository.save(snackMachine);
      snackMachine.insertMoney(Money.Dollar);
      const events = domainEventsOf(snackMachine);
      await repository.save(snackMachine);
      return events;
    });

    const records = await outboxRecords();
    expect(records).toEqual([...created, ...inserted].map(toRecord));
    expect(records.map(({ eventType }) => eventType)).toEqual([
      EventType.SnackMachineCreated,
      EventType.SnacksLoaded,
      EventType.SnacksLoaded,
      EventType.SnacksLoaded,
      EventType.MoneyLoaded,
      EventType.MoneyInserted,
    ]);
  });

  it('should delete a snack machine with its slots and write its deleted event to the outbox', async () => {
    const snackMachine = aNewSnackMachine();
    await inContext(async () => repository.save(snackMachine));
    await orm.em.fork().nativeDelete(OutboxEntity, {});

    const deleted = await inContext(async () => {
      const found = await repository.findOne(snackMachine.id);
      assert(found, 'the snack machine should exist');
      found.delete();
      const events = domainEventsOf(found);
      await repository.delete(found);
      return events;
    });

    await expect(countOf(snackMachine)).resolves.toEqual({ snackMachines: 0, slots: 0, snacks: 3 });
    const records = await outboxRecords();
    expect(records).toEqual(deleted.map(toRecord));
    expect(records.map(({ eventType }) => eventType)).toEqual([EventType.SnackMachineDeleted]);
  });

  it('should keep the snack machine when its deleted event cannot be written to the outbox', async () => {
    const snackMachine = aNewSnackMachine();
    await inContext(async () => repository.save(snackMachine));

    await expect(
      inContext(async () => {
        const found = await repository.findOne(snackMachine.id);
        assert(found, 'the snack machine should exist');
        found.delete();
        const [deletedEvent] = domainEventsOf(found);
        await orm.em.fork().insert(OutboxEntity, {
          eventId: deletedEvent.eventId,
          eventType: deletedEvent.eventType,
          occurredAt: deletedEvent.timestamp,
          content: '{}',
        });
        await repository.delete(found);
      }),
    ).rejects.toThrow('outbox_event_id_unique');

    await expect(countOf(snackMachine)).resolves.toEqual({ snackMachines: 1, slots: 3, snacks: 3 });
  });
});
