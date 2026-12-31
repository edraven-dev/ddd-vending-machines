import { EntityManager, EntityRepository, LockMode } from '@mikro-orm/core';
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { MikroORM } from '@mikro-orm/postgresql';
import { Test } from '@nestjs/testing';
import { trace } from '@opentelemetry/api';
import { Id, Money } from '@vending-machines/shared';
import { recordSpans } from '../../../../../../tools/vitest/record-spans';
import { CashMove, CashMoveKind } from '../../../domain/cash-move';
import CashMoveEntity from '../../../infrastructure/persistence/cash-move.entity';
import { CashMoveMapper } from '../../../infrastructure/persistence/cash-move.mapper';
import HeadOfficeAtmEntity from '../../../infrastructure/persistence/head-office-atm.entity';
import HeadOfficeSnackMachineEntity from '../../../infrastructure/persistence/head-office-snack-machine.entity';
import HeadOfficeEntity from '../../../infrastructure/persistence/head-office.entity';
import { MikroOrmCashMoveRepository } from '../../../infrastructure/persistence/mikro-orm-cash-move.repository';

const orm = new MikroORM({
  dbName: 'unused',
  metadataProvider: ReflectMetadataProvider,
  entities: [CashMoveEntity, HeadOfficeEntity, HeadOfficeAtmEntity, HeadOfficeSnackMachineEntity],
});

const aMove = (attempts = 0): CashMove =>
  new CashMove(
    Id.generate(),
    CashMoveKind.LoadToAtm,
    Id.generate(),
    Id.generate(),
    new Money(1, 2, 3, 4, 5, 6),
    attempts,
    new Date('2026-12-10T12:00:00.000Z'),
  );

const anEntityOf = (move: CashMove): CashMoveEntity =>
  orm.em.fork().create(CashMoveEntity, CashMoveMapper.toPersistence(move));

describe('MikroOrmCashMoveRepository', () => {
  recordSpans();
  const entityManager = {
    flush: vi.fn<EntityManager['flush']>(),
    getReference: vi.fn<EntityManager['getReference']>(),
    remove: vi.fn<EntityManager['remove']>(),
  };
  let repository: MikroOrmCashMoveRepository;
  let ormRepository: EntityRepository<CashMoveEntity>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MikroOrmCashMoveRepository,
        { provide: getRepositoryToken(CashMoveEntity), useClass: EntityRepository<CashMoveEntity> },
        { provide: EntityManager, useValue: entityManager },
      ],
    }).compile();

    repository = module.get(MikroOrmCashMoveRepository);
    ormRepository = module.get<EntityRepository<CashMoveEntity>>(getRepositoryToken(CashMoveEntity));
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#findOne', () => {
    it('should find the move by its operation id without a lock when the lock is not asked for', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const id = Id.generate();

      await repository.findOne(id);
      await repository.findOne(id, {});
      await repository.findOne(id, { lock: false });

      expect(findOne.mock.calls).toStrictEqual([
        [{ id: id.value }, {}],
        [{ id: id.value }, {}],
        [{ id: id.value }, {}],
      ]);
    });

    it('should lock the move for the rest of the transaction when asked to', async () => {
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const id = Id.generate();

      await repository.findOne(id, { lock: true });

      expect(findOne.mock.calls).toStrictEqual([[{ id: id.value }, { lockMode: LockMode.PESSIMISTIC_WRITE }]]);
    });

    it('should return null when there is no such move', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);

      await expect(repository.findOne(Id.generate(), { lock: true })).resolves.toBeNull();
    });

    it('should return the stored move', async () => {
      const move = aMove(2);
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => anEntityOf(move));

      const found = await repository.findOne(move.id, { lock: true });

      assert(found instanceof CashMove, 'the stored move should be found');
      expect(CashMoveMapper.toPersistence(found)).toStrictEqual(CashMoveMapper.toPersistence(move));
    });
  });

  describe('#findByHeadOffice', () => {
    it('should return every move of the head office', async () => {
      const moves = [aMove(), aMove(1)];
      const find = vi
        .spyOn(ormRepository, 'find')
        .mockImplementation(async () => moves.map((move) => anEntityOf(move)));
      const headOfficeId = Id.generate();

      const found = await repository.findByHeadOffice(headOfficeId);

      expect(find.mock.calls).toStrictEqual([[{ headOffice: headOfficeId.value }]]);
      expect(found.map((move) => CashMoveMapper.toPersistence(move))).toStrictEqual(
        moves.map((move) => CashMoveMapper.toPersistence(move)),
      );
    });
  });

  describe('#findStale', () => {
    it('should find the moves last attempted before the given time, oldest first', async () => {
      const find = vi.spyOn(ormRepository, 'find').mockImplementation(async () => []);
      const before = new Date('2026-12-10T12:00:00.000Z');

      await repository.findStale(before);

      expect(find.mock.calls).toStrictEqual([
        [{ lastAttemptAt: { $lt: before } }, { orderBy: { lastAttemptAt: 'asc' } }],
      ]);
    });

    it('should return a move for every stale entity, in order', async () => {
      const moves = [aMove(), aMove(1)];
      vi.spyOn(ormRepository, 'find').mockImplementation(async () => moves.map((move) => anEntityOf(move)));

      const stale = await repository.findStale(new Date());

      expect(stale.map((move) => CashMoveMapper.toPersistence(move))).toStrictEqual(
        moves.map((move) => CashMoveMapper.toPersistence(move)),
      );
    });
  });

  describe('#save', () => {
    it('should create the move with the current trace when it is not stored yet, then flush', async () => {
      const move = aMove();
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      const create = vi.spyOn(ormRepository, 'create').mockImplementation(() => new CashMoveEntity());

      const { traceId, spanId } = await trace.getTracer('spec').startActiveSpan('request', async (span) => {
        await repository.save(move);
        return span.spanContext();
      });

      expect(create.mock.calls).toStrictEqual([
        [{ ...CashMoveMapper.toPersistence(move), traceContext: { traceparent: `00-${traceId}-${spanId}-01` } }],
      ]);
      expect(entityManager.flush).toHaveBeenCalledOnce();
      expect(create.mock.invocationCallOrder[0]).toBeLessThan(entityManager.flush.mock.invocationCallOrder[0]);
    });

    it('should assign the move without another trace to the stored entity, then flush', async () => {
      const move = aMove();
      const entity = anEntityOf(move);
      const findOne = vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => entity);
      const assign = vi.spyOn(entity, 'assign').mockReturnThis();
      const create = vi.spyOn(ormRepository, 'create');
      move.attempted(new Date('2026-12-10T12:00:30.000Z'));

      await repository.save(move);

      expect(findOne.mock.calls).toStrictEqual([[{ id: move.id.value }]]);
      expect(assign.mock.calls).toStrictEqual([[CashMoveMapper.toPersistence(move)]]);
      expect(create).not.toHaveBeenCalled();
      expect(entityManager.flush).toHaveBeenCalledOnce();
      expect(assign.mock.invocationCallOrder[0]).toBeLessThan(entityManager.flush.mock.invocationCallOrder[0]);
    });

    it('should reject when the flush fails', async () => {
      vi.spyOn(ormRepository, 'findOne').mockImplementation(async () => null);
      vi.spyOn(ormRepository, 'create').mockImplementation(() => new CashMoveEntity());
      entityManager.flush.mockRejectedValueOnce(new Error('connection lost'));

      await expect(repository.save(aMove())).rejects.toThrow('connection lost');
    });
  });

  describe('#delete', () => {
    it('should remove the move by its operation id, then flush', async () => {
      const reference = new CashMoveEntity();
      entityManager.getReference.mockImplementation(() => reference);
      const move = aMove();

      await repository.delete(move);

      expect(entityManager.getReference.mock.calls).toStrictEqual([[CashMoveEntity, move.id.value]]);
      expect(entityManager.remove.mock.calls).toStrictEqual([[reference]]);
      expect(entityManager.flush).toHaveBeenCalledOnce();
      expect(entityManager.remove.mock.invocationCallOrder[0]).toBeLessThan(
        entityManager.flush.mock.invocationCallOrder[0],
      );
    });
  });
});
