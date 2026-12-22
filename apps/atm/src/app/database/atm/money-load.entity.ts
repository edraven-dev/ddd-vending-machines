import { BaseEntity, type Opt, PrimaryKeyProp } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import AtmEntity from './atm.entity';

@Entity({ tableName: 'money_load' })
export default class MoneyLoadEntity extends BaseEntity {
  [PrimaryKeyProp]?: 'operationId';

  @PrimaryKey({ type: 'uuid' })
  operationId!: string;

  @Index()
  @ManyToOne(() => AtmEntity, { mapToPk: true, fieldName: 'atm_id', deleteRule: 'cascade' })
  atmId!: string;

  @Property({ type: 'timestamptz', defaultRaw: 'current_timestamp' })
  loadedAt!: Opt<Date>;
}
