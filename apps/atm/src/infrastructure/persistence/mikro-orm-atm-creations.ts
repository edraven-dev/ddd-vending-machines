import { EntityManager } from '@mikro-orm/core';
import { Injectable, Provider } from '@nestjs/common';
import { Id } from '@vending-machines/shared';
import { AtmCreations } from '../../application/ports/atm-creations';
import AtmCreationEntity from './atm-creation.entity';

@Injectable()
export class MikroOrmAtmCreations implements AtmCreations {
  constructor(private readonly em: EntityManager) {}

  async record(operationId: Id, atmId: Id): Promise<Id> {
    const creation = await this.em.upsert(
      AtmCreationEntity,
      { operationId: operationId.value, atmId: atmId.value },
      { onConflictAction: 'ignore' },
    );
    return Id.from(creation.atmId);
  }
}

export const AtmCreationsProvider: Provider = {
  provide: AtmCreations,
  useClass: MikroOrmAtmCreations,
};
