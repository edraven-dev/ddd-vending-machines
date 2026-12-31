import { EntityManager, EntityRepository, LoadStrategy, LockMode } from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { Injectable, Provider } from '@nestjs/common';
import { Outbox } from '@vending-machines/events/outbox';
import type { Id } from '@vending-machines/shared';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import HeadOfficeEntity from './head-office.entity';
import { HeadOfficeMapper } from './head-office.mapper';

@Injectable()
export class MikroOrmHeadOfficeRepository implements HeadOfficeRepository {
  constructor(
    @InjectRepository(HeadOfficeEntity)
    private readonly headOfficeRepository: EntityRepository<HeadOfficeEntity>,
    private readonly em: EntityManager,
    private readonly outbox: Outbox,
  ) {}

  async findOne(id: Id, options?: { lock?: boolean }): Promise<HeadOffice | null> {
    const headOfficeEntity = await this.headOfficeRepository.findOne(
      { id: id.value },
      {
        populate: ['atms', 'snackMachines'],
        // In a query of their own, so that they are read once the lock is held
        ...(options?.lock && { lockMode: LockMode.PESSIMISTIC_WRITE, strategy: LoadStrategy.SELECT_IN }),
      },
    );

    if (!headOfficeEntity) {
      return null;
    }

    return HeadOfficeMapper.toDomain(headOfficeEntity);
  }

  async findByAtmId(atmId: Id): Promise<HeadOffice | null> {
    const headOfficeEntity = await this.headOfficeRepository.findOne(
      { atms: { atmId: atmId.value } },
      { populate: ['atms', 'snackMachines'], lockMode: LockMode.PESSIMISTIC_WRITE },
    );

    if (!headOfficeEntity) {
      return null;
    }

    return HeadOfficeMapper.toDomain(headOfficeEntity);
  }

  async findExpired(now: Date): Promise<HeadOffice[]> {
    const headOfficeEntities = await this.headOfficeRepository.find(
      { expiresAt: { $lte: now } },
      { populate: ['atms', 'snackMachines'] },
    );

    return headOfficeEntities.map((headOfficeEntity) => HeadOfficeMapper.toDomain(headOfficeEntity));
  }

  async save(headOffice: HeadOffice): Promise<void> {
    const existingEntity = await this.headOfficeRepository.findOne(
      { id: headOffice.id.value },
      { populate: ['atms', 'snackMachines'] },
    );

    if (existingEntity) {
      existingEntity.assign(HeadOfficeMapper.toPersistence(headOffice));
    } else {
      this.headOfficeRepository.create(HeadOfficeMapper.toPersistence(headOffice));
    }

    this.outbox.persist(headOffice.getUncommittedEvents());
    await this.em.flush();
    headOffice.uncommit();
  }

  async delete(headOffice: HeadOffice): Promise<void> {
    this.em.remove(this.em.getReference(HeadOfficeEntity, headOffice.id.value));
    this.outbox.persist(headOffice.getUncommittedEvents());
    await this.em.flush();
    headOffice.uncommit();
  }
}

export const HeadOfficeRepositoryProvider: Provider = {
  provide: HeadOfficeRepository,
  useClass: MikroOrmHeadOfficeRepository,
};
