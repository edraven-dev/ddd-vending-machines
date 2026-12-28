import { type Opt, PrimaryKeyProp } from '@mikro-orm/core';
import { Embedded, Entity, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { MoneyEmbeddable } from '@vending-machines/shared/database';
import SnackMachineEntity from './snack-machine.entity';

@Entity({ tableName: 'money_unload' })
export default class MoneyUnloadEntity {
  [PrimaryKeyProp]?: 'operationId';

  @PrimaryKey({ type: 'uuid' })
  operationId!: string;

  @Index()
  @ManyToOne(() => SnackMachineEntity, { mapToPk: true, fieldName: 'snack_machine_id', deleteRule: 'cascade' })
  snackMachineId!: string;

  @Embedded(() => MoneyEmbeddable)
  money!: MoneyEmbeddable;

  @Property({ type: 'timestamptz', defaultRaw: 'current_timestamp' })
  unloadedAt!: Opt<Date>;
}
