import { EntityManager, EntityRepository, LockMode, UniqueConstraintViolationException } from '@mikro-orm/core';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { Test } from '@nestjs/testing';
import { Outbox } from '@vending-machines/events/outbox';
import { Id, Money } from '@vending-machines/shared';
import { EntityAlreadyExistsException } from '@vending-machines/shared/application';
import { Atm } from '../../../domain/atm';
import AtmEntity from '../../../infrastructure/persistence/atm.entity';
import { AtmMapper } from '../../../infrastructure/persistence/atm.mapper';
import { MikroOrmAtmRepository } from '../../../infrastructure/persistence/mikro-orm-atm.repository';

describe('MikroOrmAtmRepository', () => {
  const id = Id.generate();
  const entityManagerMock = {
    flush: vi.fn<EntityManager['flush']>(),
    getReference: vi.fn<EntityManager['getReference']>(),
    remove: vi.fn<EntityManager['remove']>(),
  };
  const outbox = { persist: vi.fn<Outbox['persist']>() };
  let staged: object[][];
  let repository: MikroOrmAtmRepository;
  let ormRepository: EntityRepository<AtmEntity>;

  const anAtmWithEvents = (): Atm => {
    const atm = new Atm(id, 1);
    atm.loadMoney(Money.Dollar);
    return atm;
  };

  const aDeletedAtm = (): Atm => {
    const atm = new Atm(id, 1);
    atm.delete();
    return atm;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MikroOrmAtmRepository,
        {
          provide: getRepositoryToken(AtmEntity),
          useClass: EntityRepository<AtmEntity>,
        },
        { provide: EntityManager, useValue: entityManagerMock },
        { provide: Outbox, useValue: outbox },
      ],
    }).compile();

    repository = module.get<MikroOrmAtmRepository>(MikroOrmAtmRepository);
    ormRepository = module.get<EntityRepository<AtmEntity>>(getRepositoryToken(AtmEntity));
  });

  beforeEach(() => {
    staged = [];
    outbox.persist.mockImplementation((events) => {
      staged.push([...events]);
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#findOne', () => {
    it('should read the atm by id without a lock', async () => {
      const atmEntity = new AtmEntity();
      atmEntity.id = id.value;
      atmEntity.money = Money.Dollar;
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => atmEntity);

      await repository.findOne(id);

      expect(findOne.mock.lastCall).toStrictEqual([{ id: id.value }, {}]);
    });

    it.each([{}, { lock: false }])('should read the atm without a lock when given %o', async (options) => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id, options);

      expect(findOne.mock.lastCall).toStrictEqual([{ id: id.value }, {}]);
    });

    it('should lock the row of the atm for update when asked to', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id, { lock: true });

      expect(findOne.mock.lastCall).toStrictEqual([{ id: id.value }, { lockMode: LockMode.PESSIMISTIC_WRITE }]);
    });

    it('should return null if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const result = await repository.findOne(id);

      expect(result).toBeNull();
    });

    it('should return Atm if ormRepository.findOne returns AtmEntity', async () => {
      const atmEntity = new AtmEntity();
      atmEntity.id = id.value;
      atmEntity.money = Money.Dollar;
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => atmEntity);

      const result = await repository.findOne(id);

      assert(result instanceof Atm, 'result should be an instance of Atm');
      expect(result.id).toEqual(id);
      expect(result.moneyInside.oneDollarCount).toBe(1);
    });
  });

  describe('#add', () => {
    it('should insert the atm and its events in one flush, without looking for the atm first', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne');
      const create = vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      const atm = anAtmWithEvents();
      const events = [...atm.getUncommittedEvents()];

      await repository.add(atm);

      expect(create.mock.calls).toStrictEqual([[AtmMapper.toPersistence(atm)]]);
      expect(staged).toEqual([events]);
      expect(entityManagerMock.flush).toHaveBeenCalledOnce();
      expect(findOne).not.toHaveBeenCalled();
      expect(atm.getUncommittedEvents()).toEqual([]);
    });

    it('should throw EntityAlreadyExistsException and keep the events of the atm if its id is taken', async () => {
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      entityManagerMock.flush.mockRejectedValueOnce(new UniqueConstraintViolationException(new Error('duplicate key')));
      const atm = anAtmWithEvents();
      const events = [...atm.getUncommittedEvents()];

      await expect(repository.add(atm)).rejects.toThrow(
        new EntityAlreadyExistsException(`Atm with id ${id.value} already exists`),
      );

      expect(atm.getUncommittedEvents()).toEqual(events);
    });

    it('should rethrow any other error and keep the events of the atm', async () => {
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      const error = new Error('connection lost');
      entityManagerMock.flush.mockRejectedValueOnce(error);
      const atm = anAtmWithEvents();
      const events = [...atm.getUncommittedEvents()];

      await expect(repository.add(atm)).rejects.toBe(error);

      expect(atm.getUncommittedEvents()).toEqual(events);
    });
  });

  describe('#save', () => {
    it('should call ormRepository.findOne with proper id', async () => {
      const atmEntity = new AtmEntity();
      vi.spyOn(atmEntity, 'assign').mockReturnThis();
      atmEntity.id = id.value;
      atmEntity.money = Money.Dollar;
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => atmEntity);
      const atm = new Atm(id, 1);
      atm.moneyInside = Money.Dollar;

      await repository.save(atm);

      expect(findOne).toHaveBeenCalledWith({ id: id.value });
    });

    it('should call ormRepository.create if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const create = vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      const atm = new Atm(id, 1);
      atm.moneyInside = Money.Dollar;

      await repository.save(atm);

      expect(create).toHaveBeenCalled();
    });

    it('should call entityManager.flush', async () => {
      const atmEntity = new AtmEntity();
      vi.spyOn(atmEntity, 'assign').mockReturnThis();
      atmEntity.id = id.value;
      atmEntity.money = Money.Dollar;
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => atmEntity);
      const atm = new Atm(id, 1);
      atm.moneyInside = Money.Dollar;

      await repository.save(atm);

      expect(entityManagerMock.flush).toHaveBeenCalled();
    });

    it('should stage the events of the atm in the outbox before flushing', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      const atm = anAtmWithEvents();
      const events = [...atm.getUncommittedEvents()];

      await repository.save(atm);

      expect(staged).toEqual([events]);
      expect(outbox.persist.mock.invocationCallOrder[0]).toBeLessThan(
        entityManagerMock.flush.mock.invocationCallOrder[0],
      );
    });

    it('should clear the events of the atm only after the flush succeeded', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      const atm = anAtmWithEvents();
      const uncommit = vi.spyOn(atm, 'uncommit');

      await repository.save(atm);

      expect(entityManagerMock.flush.mock.invocationCallOrder[0]).toBeLessThan(uncommit.mock.invocationCallOrder[0]);
      expect(atm.getUncommittedEvents()).toEqual([]);
    });

    it('should keep the events of the atm when the flush fails', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new AtmEntity());
      entityManagerMock.flush.mockRejectedValueOnce(new Error('connection lost'));
      const atm = anAtmWithEvents();
      const events = [...atm.getUncommittedEvents()];

      await expect(repository.save(atm)).rejects.toThrow('connection lost');

      expect(atm.getUncommittedEvents()).toEqual(events);
    });
  });

  describe('#delete', () => {
    it('should call entityManager.getReference with proper id', async () => {
      const getReference = entityManagerMock.getReference.mockImplementation(() => new AtmEntity());

      await repository.delete(aDeletedAtm());

      expect(getReference).toHaveBeenCalledWith(AtmEntity, id.value);
    });

    it('should call entityManager.remove with reference returned by entityManager.getReference', async () => {
      const atmRef = new AtmEntity();
      entityManagerMock.getReference.mockImplementation(() => atmRef);

      await repository.delete(aDeletedAtm());

      expect(entityManagerMock.remove).toHaveBeenCalledWith(atmRef);
    });

    it('should remove the atm and stage its events before a single flush', async () => {
      const atm = aDeletedAtm();
      const events = [...atm.getUncommittedEvents()];

      await repository.delete(atm);

      expect(staged).toEqual([events]);
      expect(entityManagerMock.flush).toHaveBeenCalledOnce();
      const [flushedAt] = entityManagerMock.flush.mock.invocationCallOrder;
      expect(entityManagerMock.remove.mock.invocationCallOrder[0]).toBeLessThan(flushedAt);
      expect(outbox.persist.mock.invocationCallOrder[0]).toBeLessThan(flushedAt);
    });

    it('should clear the events of the atm only after the flush succeeded', async () => {
      const atm = aDeletedAtm();
      const uncommit = vi.spyOn(atm, 'uncommit');

      await repository.delete(atm);

      expect(entityManagerMock.flush.mock.invocationCallOrder[0]).toBeLessThan(uncommit.mock.invocationCallOrder[0]);
      expect(atm.getUncommittedEvents()).toEqual([]);
    });

    it('should keep the events of the atm when the flush fails', async () => {
      entityManagerMock.flush.mockRejectedValueOnce(new Error('connection lost'));
      const atm = aDeletedAtm();
      const events = [...atm.getUncommittedEvents()];

      await expect(repository.delete(atm)).rejects.toThrow('connection lost');

      expect(atm.getUncommittedEvents()).toEqual(events);
    });
  });
});
