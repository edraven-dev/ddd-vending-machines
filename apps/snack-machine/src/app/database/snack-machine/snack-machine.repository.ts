import { EntityManager, EntityRepository, LoadStrategy, LockMode } from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { Injectable, Provider } from '@nestjs/common';
import { Outbox } from '@vending-machines/events/outbox';
import type { Id } from '@vending-machines/shared';
import { SnackMachine } from '../../snack-machine/snack-machine';
import { SnackMachineRepository } from '../../snack-machine/snack-machine.repository.interface';
import SnackMachineEntity from './snack-machine.entity';
import { SnackMachineMapper } from './snack-machine.mapper';

@Injectable()
export class MikroOrmSnackMachineRepository implements SnackMachineRepository {
  constructor(
    @InjectRepository(SnackMachineEntity)
    private readonly snackMachineRepository: EntityRepository<SnackMachineEntity>,
    private readonly em: EntityManager,
    private readonly outbox: Outbox,
  ) {}

  async exists(id: Id): Promise<boolean> {
    return (await this.snackMachineRepository.count({ id: id.value })) > 0;
  }

  async findOne(id: Id, options?: { lock?: boolean }): Promise<SnackMachine | null> {
    const snackMachineEntity = await this.snackMachineRepository.findOne(
      { id: id.value },
      {
        populate: ['slots', 'slots.snackPile', 'slots.snackPile.snack'],
        ...(options?.lock && { lockMode: LockMode.PESSIMISTIC_WRITE, strategy: LoadStrategy.SELECT_IN }),
      },
    );

    if (!snackMachineEntity) {
      return null;
    }

    return SnackMachineMapper.toDomain(snackMachineEntity);
  }

  async save(snackMachine: SnackMachine): Promise<void> {
    const existingEntity = await this.snackMachineRepository.findOne(
      { id: snackMachine.id.value },
      { populate: ['slots'] },
    );

    if (existingEntity) {
      existingEntity.assign(SnackMachineMapper.toPersistence(snackMachine));
    } else {
      this.snackMachineRepository.create(SnackMachineMapper.toPersistence(snackMachine));
    }

    this.outbox.persist(snackMachine.getUncommittedEvents());
    await this.em.flush();
    snackMachine.uncommit();
  }

  async delete(snackMachine: SnackMachine): Promise<void> {
    this.em.remove(this.em.getReference(SnackMachineEntity, snackMachine.id.value));
    this.outbox.persist(snackMachine.getUncommittedEvents());
    await this.em.flush();
    snackMachine.uncommit();
  }
}

export const SnackMachineRepositoryProvider: Provider = {
  provide: SnackMachineRepository,
  useClass: MikroOrmSnackMachineRepository,
};
