import { EntityManager, EntityRepository, LoadStrategy, LockMode } from '@mikro-orm/core';
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { MikroORM } from '@mikro-orm/postgresql';
import { Test } from '@nestjs/testing';
import { AggregateType, HeadOfficeCreatedEvent } from '@vending-machines/events';
import { Outbox } from '@vending-machines/events/outbox';
import { Id, Money } from '@vending-machines/shared';
import { HeadOffice } from '../../../domain/head-office';
import HeadOfficeAtmEntity from '../../../infrastructure/persistence/head-office-atm.entity';
import HeadOfficeSnackMachineEntity from '../../../infrastructure/persistence/head-office-snack-machine.entity';
import HeadOfficeEntity from '../../../infrastructure/persistence/head-office.entity';
import { HeadOfficeMapper } from '../../../infrastructure/persistence/head-office.mapper';
import { MikroOrmHeadOfficeRepository } from '../../../infrastructure/persistence/mikro-orm-head-office.repository';

const orm = new MikroORM({
  dbName: 'unused',
  metadataProvider: ReflectMetadataProvider,
  entities: [HeadOfficeEntity, HeadOfficeAtmEntity, HeadOfficeSnackMachineEntity],
});

const createHeadOfficeEntity = (id: Id, atmIds: Id[], snackMachineIds: Id[], expiresAt: Date): HeadOfficeEntity =>
  orm.em.fork().create(HeadOfficeEntity, {
    id: id.value,
    atms: atmIds.map((atmId, index) => ({ atmId: atmId.value, number: index + 1 })),
    snackMachines: snackMachineIds.map((snackMachineId, index) => ({
      snackMachineId: snackMachineId.value,
      number: index + 1,
    })),
    balance: 0,
    cash: {
      oneCentCount: 0,
      tenCentCount: 0,
      quarterCount: 0,
      oneDollarCount: 1,
      fiveDollarCount: 0,
      twentyDollarCount: 0,
    },
    expiresAt,
  });

describe('MikroOrmHeadOfficeRepository', () => {
  const id = Id.generate();
  const atmId = Id.generate();
  const atmIds = [Id.generate(), atmId];
  const snackMachineIds = [Id.generate(), Id.generate()];
  const expiresAt = new Date('2026-11-14T12:00:00.000Z');
  const entityManager = {
    flush: vi.fn<EntityManager['flush']>(),
    getReference: vi.fn<EntityManager['getReference']>(),
    remove: vi.fn<EntityManager['remove']>(),
  };
  const staged: object[][] = [];
  const outbox = {
    persist: vi.fn<Outbox['persist']>((events) => {
      staged.push([...events]);
    }),
  };
  let repository: MikroOrmHeadOfficeRepository;
  let ormRepository: EntityRepository<HeadOfficeEntity>;

  const aCreatedHeadOffice = (): HeadOffice => {
    const headOffice = new HeadOffice(id, atmIds, snackMachineIds, expiresAt);
    headOffice.apply(
      new HeadOfficeCreatedEvent({ aggregateId: id, aggregateType: AggregateType.HeadOffice, payload: {} }),
    );
    return headOffice;
  };

  const aDeletedHeadOffice = (): HeadOffice => {
    const headOffice = new HeadOffice(id, atmIds, snackMachineIds, expiresAt);
    headOffice.delete();
    return headOffice;
  };

  const givenNoExistingEntity = (): void => {
    vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
    vi.spyOn(ormRepository, 'create').mockImplementation(() => new HeadOfficeEntity());
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MikroOrmHeadOfficeRepository,
        {
          provide: getRepositoryToken(HeadOfficeEntity),
          useClass: EntityRepository<HeadOfficeEntity>,
        },
        {
          provide: EntityManager,
          useValue: entityManager,
        },
        {
          provide: Outbox,
          useValue: outbox,
        },
      ],
    }).compile();

    repository = module.get<MikroOrmHeadOfficeRepository>(MikroOrmHeadOfficeRepository);
    ormRepository = module.get<EntityRepository<HeadOfficeEntity>>(getRepositoryToken(HeadOfficeEntity));
  });

  afterEach(() => {
    staged.length = 0;
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#findOne', () => {
    it('should call ormRepository.findOne with proper id and populated machines and no lock', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id);

      expect(findOne.mock.lastCall).toStrictEqual([{ id: id.value }, { populate: ['atms', 'snackMachines'] }]);
    });

    it('should not lock the head office when the lock is not asked for', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id, {});
      await repository.findOne(id, { lock: false });

      expect(findOne.mock.calls).toStrictEqual([
        [{ id: id.value }, { populate: ['atms', 'snackMachines'] }],
        [{ id: id.value }, { populate: ['atms', 'snackMachines'] }],
      ]);
    });

    it('should lock the head office for the rest of the transaction and read its machines after the lock when asked to', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id, { lock: true });

      expect(findOne.mock.lastCall).toStrictEqual([
        { id: id.value },
        {
          populate: ['atms', 'snackMachines'],
          lockMode: LockMode.PESSIMISTIC_WRITE,
          strategy: LoadStrategy.SELECT_IN,
        },
      ]);
    });

    it('should return the locked HeadOffice if ormRepository.findOne returns HeadOfficeEntity', async () => {
      const headOfficeEntity = createHeadOfficeEntity(id, atmIds, snackMachineIds, expiresAt);
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => headOfficeEntity);

      const result = await repository.findOne(id, { lock: true });

      assert(result instanceof HeadOffice, 'result should be an instance of HeadOffice');
      expect(result.id).toEqual(id);
      expect(result.atmIds).toEqual(atmIds);
      expect(result.snackMachineIds).toEqual(snackMachineIds);
      expect(result.cash.oneDollarCount).toBe(1);
    });

    it('should return null if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const result = await repository.findOne(id);

      expect(result).toBeNull();
    });

    it('should return HeadOffice if ormRepository.findOne returns HeadOfficeEntity', async () => {
      const headOfficeEntity = createHeadOfficeEntity(id, atmIds, snackMachineIds, expiresAt);
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => headOfficeEntity);

      const result = await repository.findOne(id);

      assert(result instanceof HeadOffice, 'result should be an instance of HeadOffice');
      expect(result.id).toEqual(id);
      expect(result.cash.oneDollarCount).toBe(1);
    });
  });

  describe('#findByAtmId', () => {
    it('should find the head office of the atm with its machines and lock it for the rest of the transaction', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findByAtmId(atmId);

      expect(findOne).toHaveBeenCalledWith(
        { atms: { atmId: atmId.value } },
        { populate: ['atms', 'snackMachines'], lockMode: LockMode.PESSIMISTIC_WRITE },
      );
    });

    it('should return null if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      const result = await repository.findByAtmId(atmId);

      expect(result).toBeNull();
    });

    it('should return HeadOffice with all its machines if ormRepository.findOne returns HeadOfficeEntity', async () => {
      const headOfficeEntity = createHeadOfficeEntity(id, atmIds, snackMachineIds, expiresAt);
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => headOfficeEntity);

      const result = await repository.findByAtmId(atmId);

      assert(result instanceof HeadOffice, 'result should be an instance of HeadOffice');
      expect(result.id).toEqual(id);
      expect(result.atmIds).toEqual(atmIds);
      expect(result.snackMachineIds).toEqual(snackMachineIds);
      expect(result.expiresAt).toEqual(expiresAt);
    });
  });

  describe('#findExpired', () => {
    it('should call ormRepository.find with head offices expiring at or before the date and populated machines', async () => {
      const before = new Date();
      const find = vi.spyOn(ormRepository, 'find').mockImplementation(async () => []);

      await repository.findExpired(before);

      expect(find).toHaveBeenCalledWith({ expiresAt: { $lte: before } }, { populate: ['atms', 'snackMachines'] });
    });

    it('should return a HeadOffice for every HeadOfficeEntity returned by ormRepository.find', async () => {
      const headOfficeEntities = [
        createHeadOfficeEntity(Id.generate(), [Id.generate()], [Id.generate()], expiresAt),
        createHeadOfficeEntity(Id.generate(), [Id.generate()], [Id.generate()], expiresAt),
      ];
      vi.spyOn(ormRepository, 'find').mockImplementation(async () => headOfficeEntities);

      const result = await repository.findExpired(new Date());

      expect(result.map((headOffice) => headOffice.id.value)).toEqual(headOfficeEntities.map((entity) => entity.id));
    });
  });

  describe('#save', () => {
    it('should call ormRepository.findOne with proper id and populated machines', async () => {
      const headOfficeEntity = createHeadOfficeEntity(id, atmIds, snackMachineIds, expiresAt);
      vi.spyOn(headOfficeEntity, 'assign').mockReturnThis();
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => headOfficeEntity);
      const headOffice = new HeadOffice(id, atmIds, snackMachineIds, expiresAt);
      headOffice.cash = Money.Dollar;

      await repository.save(headOffice);

      expect(findOne).toHaveBeenCalledWith({ id: id.value }, { populate: ['atms', 'snackMachines'] });
    });

    it('should assign the mapped data to the existing HeadOfficeEntity', async () => {
      const headOfficeEntity = createHeadOfficeEntity(id, atmIds, snackMachineIds, expiresAt);
      const assign = vi.spyOn(headOfficeEntity, 'assign').mockReturnThis();
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => headOfficeEntity);
      const headOffice = new HeadOffice(id, atmIds, snackMachineIds, expiresAt);
      headOffice.cash = Money.Dollar;

      await repository.save(headOffice);

      expect(assign).toHaveBeenCalledWith(HeadOfficeMapper.toPersistence(headOffice));
    });

    it('should call ormRepository.create with the mapped data if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const create = vi.spyOn(ormRepository, 'create').mockImplementation(() => new HeadOfficeEntity());
      const headOffice = new HeadOffice(id, atmIds, snackMachineIds, expiresAt);
      headOffice.cash = Money.Dollar;

      await repository.save(headOffice);

      expect(create).toHaveBeenCalledWith(HeadOfficeMapper.toPersistence(headOffice));
    });

    it('should stage the events of the head office in the outbox, then flush once', async () => {
      givenNoExistingEntity();
      const headOffice = aCreatedHeadOffice();
      const events = [...headOffice.getUncommittedEvents()];

      await repository.save(headOffice);

      expect(staged).toStrictEqual([events]);
      expect(entityManager.flush).toHaveBeenCalledOnce();
      expect(outbox.persist.mock.invocationCallOrder[0]).toBeLessThan(entityManager.flush.mock.invocationCallOrder[0]);
    });

    it('should clear the events of the head office only after flushing them', async () => {
      givenNoExistingEntity();
      const headOffice = aCreatedHeadOffice();
      const events = [...headOffice.getUncommittedEvents()];
      let eventsWhenFlushed: object[] = [];
      entityManager.flush.mockImplementationOnce(async () => {
        eventsWhenFlushed = [...headOffice.getUncommittedEvents()];
      });

      await repository.save(headOffice);

      expect(eventsWhenFlushed).toStrictEqual(events);
      expect(headOffice.getUncommittedEvents()).toStrictEqual([]);
    });

    it('should keep the events of the head office if the flush fails', async () => {
      givenNoExistingEntity();
      const headOffice = aCreatedHeadOffice();
      const events = [...headOffice.getUncommittedEvents()];
      entityManager.flush.mockRejectedValueOnce(new Error('connection lost'));

      await expect(repository.save(headOffice)).rejects.toThrow('connection lost');
      expect(headOffice.getUncommittedEvents()).toStrictEqual(events);
    });
  });

  describe('#delete', () => {
    it('should call entityManager.getReference with proper id', async () => {
      const getReference = entityManager.getReference.mockImplementation(() => new HeadOfficeEntity());

      await repository.delete(aDeletedHeadOffice());

      expect(getReference).toHaveBeenCalledWith(HeadOfficeEntity, id.value);
    });

    it('should remove the reference and stage the events of the head office in the outbox, then flush once', async () => {
      const headOfficeRef = new HeadOfficeEntity();
      entityManager.getReference.mockImplementation(() => headOfficeRef);
      const headOffice = aDeletedHeadOffice();
      const events = [...headOffice.getUncommittedEvents()];

      await repository.delete(headOffice);

      expect(entityManager.remove.mock.calls).toStrictEqual([[headOfficeRef]]);
      expect(staged).toStrictEqual([events]);
      expect(entityManager.flush).toHaveBeenCalledOnce();
      const [flushOrder] = entityManager.flush.mock.invocationCallOrder;
      expect(entityManager.remove.mock.invocationCallOrder[0]).toBeLessThan(flushOrder);
      expect(outbox.persist.mock.invocationCallOrder[0]).toBeLessThan(flushOrder);
    });

    it('should clear the events of the head office only after flushing them', async () => {
      const headOffice = aDeletedHeadOffice();
      const events = [...headOffice.getUncommittedEvents()];
      let eventsWhenFlushed: object[] = [];
      entityManager.flush.mockImplementationOnce(async () => {
        eventsWhenFlushed = [...headOffice.getUncommittedEvents()];
      });

      await repository.delete(headOffice);

      expect(eventsWhenFlushed).toStrictEqual(events);
      expect(headOffice.getUncommittedEvents()).toStrictEqual([]);
    });

    it('should keep the events of the head office if the flush fails', async () => {
      const headOffice = aDeletedHeadOffice();
      const events = [...headOffice.getUncommittedEvents()];
      entityManager.flush.mockRejectedValueOnce(new Error('connection lost'));

      await expect(repository.delete(headOffice)).rejects.toThrow('connection lost');
      expect(headOffice.getUncommittedEvents()).toStrictEqual(events);
    });
  });
});
