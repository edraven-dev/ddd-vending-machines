import { DeferMode, PrimaryKeyProp } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey } from '@mikro-orm/decorators/legacy';
import AtmEntity from './atm.entity';

@Entity({ tableName: 'atm_creation' })
export default class AtmCreationEntity {
  [PrimaryKeyProp]?: 'operationId';

  @PrimaryKey({ type: 'uuid' })
  operationId!: string;

  @Index()
  @ManyToOne(() => AtmEntity, {
    mapToPk: true,
    fieldName: 'atm_id',
    deleteRule: 'cascade',
    // The operation is recorded before its ATM is saved
    deferMode: DeferMode.INITIALLY_DEFERRED,
  })
  atmId!: string;
}
