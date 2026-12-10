import { type Opt, PrimaryKeyProp } from '@mikro-orm/core';
import { Embedded, Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { MoneyEmbeddable } from '@vending-machines/shared';

@Entity({ tableName: 'money_unload' })
export default class MoneyUnloadEntity {
  [PrimaryKeyProp]?: 'operationId';

  @PrimaryKey({ type: 'uuid' })
  operationId!: string;

  @Property({ type: 'uuid' })
  snackMachineId!: string;

  @Embedded(() => MoneyEmbeddable)
  money!: MoneyEmbeddable;

  @Property({ type: 'timestamptz', defaultRaw: 'current_timestamp' })
  unloadedAt!: Opt<Date>;
}
