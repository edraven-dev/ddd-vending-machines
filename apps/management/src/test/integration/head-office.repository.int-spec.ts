import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { EventType, HeadOfficeCreatedEvent, HeadOfficeDeletedEvent } from '@vending-machines/events';
import { Outbox, OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { managementEnv } from '../../config/management.env';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeFactory } from '../../domain/head-office.factory';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

describe('MikroOrmHeadOfficeRepository against PostgreSQL', () => {
  const headOfficeFactory = new HeadOfficeFactory();
  let module: TestingModule;
  let orm: MikroORM;
  let repository: HeadOfficeRepository;
  let outbox: Outbox;

  const inContext = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const outboxRows = (): Promise<OutboxEntity[]> =>
    orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } });

  const isStored = async (id: Id): Promise<boolean> => (await inContext(async () => repository.findOne(id))) !== null;

  const aCreatedHeadOffice = (atmId = Id.generate()): HeadOffice => {
    const headOffice = headOfficeFactory.create(Id.generate());
    headOffice.finishAddingAtm(atmId);
    return headOffice;
  };

  const aStoredHeadOffice = async (atmId = Id.generate()): Promise<HeadOffice> => {
    const headOffice = new HeadOffice(Id.generate(), [atmId], [Id.generate()], new Date(Date.now() + 3_600_000));
    await inContext(async () => repository.save(headOffice));
    return headOffice;
  };

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<HeadOfficeRepository>(HeadOfficeRepository);
    outbox = module.get<Outbox>(Outbox);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should create the outbox table when it starts', async () => {
    await expect(orm.em.fork().count(OutboxEntity)).resolves.toBe(0);
  });

  it('should write a new head office together with its head-office.created event', async () => {
    const headOffice = aCreatedHeadOffice();
    const [created] = headOffice.getUncommittedEvents();
    assert(created instanceof HeadOfficeCreatedEvent, 'the factory should raise HeadOfficeCreatedEvent');

    await inContext(async () => repository.save(headOffice));

    await expect(isStored(headOffice.id)).resolves.toBe(true);
    await expect(outboxRows()).resolves.toMatchObject([
      { eventId: created.eventId, eventType: EventType.HeadOfficeCreated },
    ]);
  });

  it('should write no outbox row if saving the head office fails because another head office owns its ATM', async () => {
    const atmId = Id.generate();
    await aStoredHeadOffice(atmId);
    const headOffice = aCreatedHeadOffice(atmId);

    await expect(inContext(async () => repository.save(headOffice))).rejects.toThrow('"head_office_atm_pkey"');

    await expect(isStored(headOffice.id)).resolves.toBe(false);
    await expect(outboxRows()).resolves.toStrictEqual([]);
    expect(headOffice.getUncommittedEvents()).toHaveLength(1);
  });

  it('should write the head-office.created event once when the head office is expired and saved again', async () => {
    const headOffice = aCreatedHeadOffice();

    await inContext(async () => {
      await repository.save(headOffice);
      headOffice.expire();
      await repository.save(headOffice);
    });

    await expect(outboxRows()).resolves.toMatchObject([{ eventType: EventType.HeadOfficeCreated }]);
    const stored = await inContext(async () => repository.findOne(headOffice.id));
    expect(stored?.expiresAt).toStrictEqual(headOffice.expiresAt);
  });

  it.each<{ read: string; find: (id: Id, atmId: Id) => ReturnType<HeadOfficeRepository['findOne']> }>([
    { read: 'by its id', find: (id) => repository.findOne(id) },
    { read: 'by its id with a lock', find: (id) => repository.findOne(id, { lock: true }) },
    { read: 'by the id of an ATM', find: (_id, atmId) => repository.findByAtmId(atmId) },
  ])(
    'should list the machines of a head office that is read $read in the order in which they were added',
    async ({ find }) => {
      const machineIds = [1, 2, 3].map((n) => Id.from(`01994d6e-000${n}-7000-8000-000000000000`));
      const [first, second, third] = machineIds;
      const stored = [second, third, first];
      const headOffice = new HeadOffice(Id.generate(), stored, stored, new Date(Date.now() + 3_600_000));
      await inContext(async () => repository.save(headOffice));

      const found = await module.get<UnitOfWork>(UnitOfWork).run(async () => find(headOffice.id, second));

      expect(found).toMatchObject({ atmIds: machineIds, snackMachineIds: machineIds });
    },
  );

  it('should remove the head office together with writing its head-office.deleted event', async () => {
    const { id } = await aStoredHeadOffice();

    const deleted = await inContext(async () => {
      const headOffice = await repository.findOne(id);
      assert(headOffice, 'the head office should be stored');
      headOffice.delete();
      const [event] = headOffice.getUncommittedEvents();
      await repository.delete(headOffice);
      return event;
    });

    assert(deleted instanceof HeadOfficeDeletedEvent, 'deleting the head office should raise HeadOfficeDeletedEvent');
    await expect(isStored(id)).resolves.toBe(false);
    await expect(outboxRows()).resolves.toMatchObject([
      { eventId: deleted.eventId, eventType: EventType.HeadOfficeDeleted },
    ]);
  });

  it('should keep the head office if writing its head-office.deleted event fails', async () => {
    const headOffice = await aStoredHeadOffice();
    headOffice.delete();
    await inContext(async () => {
      outbox.persist(headOffice.getUncommittedEvents());
      await orm.em.flush();
    });

    await expect(inContext(async () => repository.delete(headOffice))).rejects.toThrow('"outbox_event_id_unique"');

    await expect(isStored(headOffice.id)).resolves.toBe(true);
    await expect(outboxRows()).resolves.toHaveLength(1);
    expect(headOffice.getUncommittedEvents()).toHaveLength(1);
  });
});
