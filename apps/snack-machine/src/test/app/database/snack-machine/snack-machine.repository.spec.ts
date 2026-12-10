import { EntityManager, EntityRepository, LoadStrategy, LockMode } from '@mikro-orm/core';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { Test } from '@nestjs/testing';
import { Outbox } from '@vending-machines/events/outbox';
import { Id, Money } from '@vending-machines/shared';
import SnackMachineEntity from '../../../../app/database/snack-machine/snack-machine.entity';
import { SnackMachineMapper } from '../../../../app/database/snack-machine/snack-machine.mapper';
import { MikroOrmSnackMachineRepository } from '../../../../app/database/snack-machine/snack-machine.repository';
import { SnackMachine } from '../../../../app/snack-machine/snack-machine';

describe('MikroOrmSnackMachineRepository', () => {
  const id = Id.generate();
  const entityManagerMock = {
    flush: vi.fn<EntityManager['flush']>(),
    getReference: vi.fn<EntityManager['getReference']>(),
    remove: vi.fn<EntityManager['remove']>(),
  };
  const outboxMock = { persist: vi.fn<Outbox['persist']>() };
  let repository: MikroOrmSnackMachineRepository;
  let ormRepository: EntityRepository<SnackMachineEntity>;

  const captureStagedEvents = (): unknown[][] => {
    const staged: unknown[][] = [];
    outboxMock.persist.mockImplementationOnce((events) => {
      staged.push([...events]);
    });
    return staged;
  };

  const aSnackMachineWithEvents = (): SnackMachine => {
    const snackMachine = new SnackMachine(id);
    snackMachine.insertMoney(Money.Dollar);
    snackMachine.returnMoney();
    return snackMachine;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MikroOrmSnackMachineRepository,
        {
          provide: getRepositoryToken(SnackMachineEntity),
          useClass: EntityRepository<SnackMachineEntity>,
        },
        { provide: EntityManager, useValue: entityManagerMock },
        { provide: Outbox, useValue: outboxMock },
      ],
    }).compile();

    repository = module.get<MikroOrmSnackMachineRepository>(MikroOrmSnackMachineRepository);
    ormRepository = module.get<EntityRepository<SnackMachineEntity>>(getRepositoryToken(SnackMachineEntity));
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#exists', () => {
    it('should count by id', async () => {
      const count = vi.spyOn(ormRepository, 'count').mockResolvedValue(0);

      await repository.exists(id);

      expect(count).toHaveBeenCalledWith({ id: id.value });
    });

    it('should return true if an entity with the id exists', async () => {
      vi.spyOn(ormRepository, 'count').mockResolvedValue(1);

      await expect(repository.exists(id)).resolves.toBe(true);
    });

    it('should return false if no entity with the id exists', async () => {
      vi.spyOn(ormRepository, 'count').mockResolvedValue(0);

      await expect(repository.exists(id)).resolves.toBe(false);
    });
  });

  describe('#findOne', () => {
    it('should call ormRepository.findOne with proper id and populated slots, and nothing else', async () => {
      const spy = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id);

      expect(spy.mock.lastCall).toStrictEqual([
        { id: id.value },
        { populate: ['slots', 'slots.snackPile', 'slots.snackPile.snack'] },
      ]);
    });

    it('should read without a lock when the lock is not requested', async () => {
      const spy = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id, { lock: false });

      expect(spy.mock.lastCall).toStrictEqual([
        { id: id.value },
        { populate: ['slots', 'slots.snackPile', 'slots.snackPile.snack'] },
      ]);
    });

    it('should lock the snack machine for update and read its slots after the lock when the lock is requested', async () => {
      const spy = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await repository.findOne(id, { lock: true });

      expect(spy.mock.lastCall).toStrictEqual([
        { id: id.value },
        {
          populate: ['slots', 'slots.snackPile', 'slots.snackPile.snack'],
          lockMode: LockMode.PESSIMISTIC_WRITE,
          strategy: LoadStrategy.SELECT_IN,
        },
      ]);
    });

    it('should return null if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      const result = await repository.findOne(id);

      expect(result).toBeNull();
    });

    it('should return SnackMachine mapped from the found SnackMachineEntity', async () => {
      const snackMachineEntity = new SnackMachineEntity();
      const snackMachine = new SnackMachine(id);
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => snackMachineEntity);
      const toDomain = vi.spyOn(SnackMachineMapper, 'toDomain').mockReturnValue(snackMachine);

      const result = await repository.findOne(id);

      expect(toDomain).toHaveBeenCalledWith(snackMachineEntity);
      expect(result).toBe(snackMachine);
    });
  });

  describe('#save', () => {
    it('should call ormRepository.findOne with proper id', async () => {
      const snackMachineEntity = new SnackMachineEntity();
      vi.spyOn(snackMachineEntity, 'assign').mockReturnThis();
      const spy = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => snackMachineEntity);
      const snackMachine = new SnackMachine(id);
      snackMachine.moneyInside = Money.Dollar;

      await repository.save(snackMachine);

      expect(spy).toHaveBeenCalledWith({ id: id.value }, { populate: ['slots'] });
    });

    it('should assign the mapped data to the existing SnackMachineEntity', async () => {
      const snackMachineEntity = new SnackMachineEntity();
      const assign = vi.spyOn(snackMachineEntity, 'assign').mockReturnThis();
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => snackMachineEntity);
      const snackMachine = new SnackMachine(id);

      await repository.save(snackMachine);

      expect(assign).toHaveBeenCalledWith(SnackMachineMapper.toPersistence(snackMachine));
    });

    it('should call ormRepository.create if ormRepository.findOne returns null', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const spy = vi.spyOn(ormRepository, 'create').mockImplementation(() => new SnackMachineEntity());
      const snackMachine = new SnackMachine(id);
      snackMachine.moneyInside = Money.Dollar;

      await repository.save(snackMachine);

      expect(spy).toHaveBeenCalledWith(SnackMachineMapper.toPersistence(snackMachine));
    });

    it('should call entityManager.flush', async () => {
      const snackMachineEntity = new SnackMachineEntity();
      vi.spyOn(snackMachineEntity, 'assign').mockReturnThis();
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => snackMachineEntity);
      const snackMachine = new SnackMachine(id);

      await repository.save(snackMachine);

      expect(entityManagerMock.flush).toHaveBeenCalled();
    });

    it('should stage the events of the snack machine in the outbox before flushing', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new SnackMachineEntity());
      const snackMachine = aSnackMachineWithEvents();
      const events = [...snackMachine.getUncommittedEvents()];
      const staged = captureStagedEvents();

      await repository.save(snackMachine);

      expect(staged).toEqual([events]);
      expect(outboxMock.persist.mock.invocationCallOrder[0]).toBeLessThan(
        entityManagerMock.flush.mock.invocationCallOrder[0],
      );
    });

    it('should clear the events of the snack machine once the flush succeeded', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new SnackMachineEntity());
      const snackMachine = aSnackMachineWithEvents();

      await repository.save(snackMachine);

      expect(snackMachine.getUncommittedEvents()).toEqual([]);
    });

    it('should keep the events of the snack machine when the flush fails', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new SnackMachineEntity());
      entityManagerMock.flush.mockRejectedValueOnce(new Error('connection lost'));
      const snackMachine = aSnackMachineWithEvents();
      const events = [...snackMachine.getUncommittedEvents()];

      await expect(repository.save(snackMachine)).rejects.toThrow('connection lost');

      expect(snackMachine.getUncommittedEvents()).toEqual(events);
    });
  });

  describe('#delete', () => {
    it('should call entityManager.getReference with proper id', async () => {
      const getReference = entityManagerMock.getReference.mockImplementation(() => new SnackMachineEntity());

      await repository.delete(new SnackMachine(id));

      expect(getReference).toHaveBeenCalledWith(SnackMachineEntity, id.value);
    });

    it('should remove the reference returned by entityManager.getReference and flush once', async () => {
      const snackMachineRef = new SnackMachineEntity();
      entityManagerMock.getReference.mockImplementation(() => snackMachineRef);

      await repository.delete(new SnackMachine(id));

      expect(entityManagerMock.remove).toHaveBeenCalledWith(snackMachineRef);
      expect(entityManagerMock.flush).toHaveBeenCalledOnce();
    });

    it('should stage the events of the snack machine in the outbox before its single flush', async () => {
      const snackMachine = new SnackMachine(id);
      snackMachine.delete();
      const events = [...snackMachine.getUncommittedEvents()];
      const staged = captureStagedEvents();

      await repository.delete(snackMachine);

      expect(staged).toEqual([events]);
      expect(entityManagerMock.flush).toHaveBeenCalledOnce();
      expect(entityManagerMock.remove.mock.invocationCallOrder[0]).toBeLessThan(
        entityManagerMock.flush.mock.invocationCallOrder[0],
      );
      expect(outboxMock.persist.mock.invocationCallOrder[0]).toBeLessThan(
        entityManagerMock.flush.mock.invocationCallOrder[0],
      );
    });

    it('should clear the events of the snack machine once the flush succeeded', async () => {
      const snackMachine = new SnackMachine(id);
      snackMachine.delete();

      await repository.delete(snackMachine);

      expect(snackMachine.getUncommittedEvents()).toEqual([]);
    });
  });
});
