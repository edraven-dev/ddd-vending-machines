import {
  EntityManager,
  EntityRepository,
  LoadStrategy,
  LockMode,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { Injectable, Provider } from '@nestjs/common';
import { Outbox } from '@vending-machines/events/outbox';
import type { Id } from '@vending-machines/shared';
import { EntityAlreadyExistsException } from '@vending-machines/shared/application';
import { SnackMachine } from '../../domain/snack-machine';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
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

  // Only inserts. save() would overwrite a snack machine that another creation with the same id has just stored
  async add(snackMachine: SnackMachine): Promise<void> {
    this.snackMachineRepository.create(SnackMachineMapper.toPersistence(snackMachine));
    this.outbox.persist(snackMachine.getUncommittedEvents());
    try {
      await this.em.flush();
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new EntityAlreadyExistsException(`Snack machine with id ${snackMachine.id.value} already exists`, {
          cause: error,
        });
      }
      throw error;
    }
    snackMachine.uncommit();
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
