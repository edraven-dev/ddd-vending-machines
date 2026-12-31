import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { EventType, HeadOfficeDeletedEvent } from '@vending-machines/events';
import { Outbox, OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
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

  const aCreatedHeadOffice = (atmId = Id.generate()): HeadOffice => headOfficeFactory.create(atmId, Id.generate());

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

  it('should write a new head office together with its events', async () => {
    const headOffice = aCreatedHeadOffice();
    const events = [...headOffice.getUncommittedEvents()];

    await inContext(async () => repository.save(headOffice));

    await expect(isStored(headOffice.id)).resolves.toBe(true);
    const rows = await outboxRows();
    expect(rows.map(({ eventType }) => eventType)).toEqual([
      EventType.HeadOfficeCreated,
      EventType.AtmAdded,
      EventType.SnackMachineAdded,
    ]);
    expect(events).toMatchObject(rows.map(({ eventId }) => ({ eventId })));
  });

  it.each([{ lock: false }, { lock: true }])(
    'should read the machines in the order of their ids, so the oldest first (lock: $lock)',
    async ({ lock }) => {
      const [first, second, third] = [1, 2, 3].map((n) => Id.from(`01994d6e-000${n}-7000-8000-000000000000`));
      const ids = [second, third, first];
      const id = Id.generate();
      await inContext(async () => repository.save(new HeadOffice(id, ids, ids, new Date())));

      const stored = await inContext(async () => orm.em.transactional(async () => repository.findOne(id, { lock })));

      expect(stored?.atmIds).toEqual([first, second, third]);
      expect(stored?.snackMachineIds).toEqual([first, second, third]);
    },
  );

  it('should write no outbox row if saving the head office fails because another head office owns its ATM', async () => {
    const atmId = Id.generate();
    await aStoredHeadOffice(atmId);
    const headOffice = aCreatedHeadOffice(atmId);

    await expect(inContext(async () => repository.save(headOffice))).rejects.toThrow('"head_office_atm_pkey"');

    await expect(isStored(headOffice.id)).resolves.toBe(false);
    await expect(outboxRows()).resolves.toStrictEqual([]);
    expect(headOffice.getUncommittedEvents()).toHaveLength(3);
  });

  it('should write only the event of the added machine when the head office is saved again', async () => {
    const headOffice = aCreatedHeadOffice();

    await inContext(async () => repository.save(headOffice));
    headOffice.addAtm(Id.generate());
    await inContext(async () => repository.save(headOffice));

    await expect(outboxRows()).resolves.toMatchObject([
      { eventType: EventType.HeadOfficeCreated },
      { eventType: EventType.AtmAdded },
      { eventType: EventType.SnackMachineAdded },
      { eventType: EventType.AtmAdded },
    ]);
    const stored = await inContext(async () => repository.findOne(headOffice.id));
    expect(stored?.atmIds).toEqual(headOffice.atmIds);
  });

  it('should find the ids of the head offices that have expired', async () => {
    const now = new Date();
    const [expired, current] = [now, new Date(now.getTime() + 1)].map(
      (expiresAt) => new HeadOffice(Id.generate(), [Id.generate()], [Id.generate()], expiresAt),
    );
    await inContext(async () => repository.save(expired));
    await inContext(async () => repository.save(current));

    await expect(inContext(async () => repository.findExpiredIds(now))).resolves.toEqual([expired.id]);
  });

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
