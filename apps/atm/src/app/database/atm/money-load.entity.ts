import { BaseEntity, type Opt, PrimaryKeyProp } from '@mikro-orm/core';
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

@Entity({ tableName: 'money_load' })
export default class MoneyLoadEntity extends BaseEntity {
  [PrimaryKeyProp]?: 'operationId';

  @PrimaryKey({ type: 'uuid' })
  operationId!: string;

  @Property({ type: 'uuid' })
  atmId!: string;

  @Property({ type: 'timestamptz', defaultRaw: 'current_timestamp' })
  loadedAt!: Opt<Date>;
}
