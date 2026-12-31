import { EntityManager, EntityRepository, LockMode } from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { Injectable, Provider } from '@nestjs/common';
import type { Id } from '@vending-machines/shared';
import { currentTrace } from '@vending-machines/shared/database';
import { CashMove } from '../../domain/cash-move';
import { CashMoveRepository } from '../../domain/cash-move.repository';
import CashMoveEntity from './cash-move.entity';
import { CashMoveMapper } from './cash-move.mapper';

@Injectable()
export class MikroOrmCashMoveRepository implements CashMoveRepository {
  constructor(
    @InjectRepository(CashMoveEntity)
    private readonly cashMoveRepository: EntityRepository<CashMoveEntity>,
    private readonly em: EntityManager,
  ) {}

  async findOne(id: Id, options?: { lock?: boolean }): Promise<CashMove | null> {
    const cashMoveEntity = await this.cashMoveRepository.findOne(
      { id: id.value },
      { ...(options?.lock && { lockMode: LockMode.PESSIMISTIC_WRITE }) },
    );

    if (!cashMoveEntity) {
      return null;
    }

    return CashMoveMapper.toDomain(cashMoveEntity);
  }

  async findByHeadOffice(headOfficeId: Id): Promise<CashMove[]> {
    const cashMoveEntities = await this.cashMoveRepository.find({ headOffice: headOfficeId.value });

    return cashMoveEntities.map((cashMoveEntity) => CashMoveMapper.toDomain(cashMoveEntity));
  }

  async findStale(before: Date): Promise<CashMove[]> {
    const cashMoveEntities = await this.cashMoveRepository.find(
      { lastAttemptAt: { $lt: before } },
      { orderBy: { lastAttemptAt: 'asc' } },
    );

    return cashMoveEntities.map((cashMoveEntity) => CashMoveMapper.toDomain(cashMoveEntity));
  }

  async save(move: CashMove): Promise<void> {
    const existingEntity = await this.cashMoveRepository.findOne({ id: move.id.value });

    if (existingEntity) {
      existingEntity.assign(CashMoveMapper.toPersistence(move));
    } else {
      this.cashMoveRepository.create({ ...CashMoveMapper.toPersistence(move), traceContext: currentTrace() });
    }

    await this.em.flush();
  }

  async delete(move: CashMove): Promise<void> {
    this.em.remove(this.em.getReference(CashMoveEntity, move.id.value));
    await this.em.flush();
  }
}

export const CashMoveRepositoryProvider: Provider = {
  provide: CashMoveRepository,
  useClass: MikroOrmCashMoveRepository,
};
