import { EntityManager } from '@mikro-orm/core';
import { Injectable, Provider } from '@nestjs/common';
import { Id } from '@vending-machines/shared';
import { SnackMachineCreations } from '../../application/ports/snack-machine-creations';
import SnackMachineCreationEntity from './snack-machine-creation.entity';

@Injectable()
export class MikroOrmSnackMachineCreations implements SnackMachineCreations {
  constructor(private readonly em: EntityManager) {}

  async record(operationId: Id, snackMachineId: Id): Promise<Id> {
    const creation = await this.em.upsert(
      SnackMachineCreationEntity,
      { operationId: operationId.value, snackMachineId: snackMachineId.value },
      { onConflictAction: 'ignore' },
    );
    return Id.from(creation.snackMachineId);
  }
}

export const SnackMachineCreationsProvider: Provider = {
  provide: SnackMachineCreations,
  useClass: MikroOrmSnackMachineCreations,
};
