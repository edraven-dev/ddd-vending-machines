import { EntityManager, EntityRepository, LockMode } from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { Injectable, Provider } from '@nestjs/common';
import { Outbox } from '@vending-machines/events/outbox';
import type { Id } from '@vending-machines/shared';
import { Atm } from '../../atm/atm';
import { AtmRepository } from '../../atm/atm.repository.interface';
import AtmEntity from './atm.entity';
import { AtmMapper } from './atm.mapper';

@Injectable()
export class MikroOrmAtmRepository implements AtmRepository {
  constructor(
    @InjectRepository(AtmEntity)
    private readonly atmRepository: EntityRepository<AtmEntity>,
    private readonly em: EntityManager,
    private readonly outbox: Outbox,
  ) {}

  async exists(id: Id): Promise<boolean> {
    return (await this.atmRepository.count({ id: id.value })) > 0;
  }

  async findOne(id: Id, options?: { lock?: boolean }): Promise<Atm | null> {
    const atmEntity = await this.atmRepository.findOne(
      { id: id.value },
      { ...(options?.lock && { lockMode: LockMode.PESSIMISTIC_WRITE }) },
    );

    if (!atmEntity) {
      return null;
    }

    return AtmMapper.toDomain(atmEntity);
  }

  async save(atm: Atm): Promise<void> {
    const existingEntity = await this.atmRepository.findOne({ id: atm.id.value });

    if (existingEntity) {
      existingEntity.assign(AtmMapper.toPersistence(atm));
    } else {
      this.atmRepository.create(AtmMapper.toPersistence(atm));
    }

    this.outbox.persist(atm.getUncommittedEvents());
    await this.em.flush();
    atm.uncommit();
  }

  async delete(atm: Atm): Promise<void> {
    this.em.remove(this.em.getReference(AtmEntity, atm.id.value));
    this.outbox.persist(atm.getUncommittedEvents());
    await this.em.flush();
    atm.uncommit();
  }
}

export const AtmRepositoryProvider: Provider = {
  provide: AtmRepository,
  useClass: MikroOrmAtmRepository,
};
