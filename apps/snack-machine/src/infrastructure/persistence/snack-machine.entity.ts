import { BaseEntity, Cascade, Collection, type Opt } from '@mikro-orm/core';
import { Embedded, Entity, OneToMany, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { MoneyEmbeddable } from '@vending-machines/shared/database';
import SlotEntity from './slot.entity';

@Entity({ tableName: 'snack_machine' })
export default class SnackMachineEntity extends BaseEntity {
  @PrimaryKey({ type: 'uuid' })
  id!: string;

  // Postgres counts the snack machines and accepts no other number
  @Property({ type: 'int', generated: 'identity' })
  number!: Opt<number>;

  @Embedded(() => MoneyEmbeddable)
  money!: MoneyEmbeddable;

  @Property({ type: 'varchar', length: 255 })
  moneyInTransaction!: string;

  @OneToMany(() => SlotEntity, (slot) => slot.snackMachine, { cascade: [Cascade.ALL], orphanRemoval: true })
  slots = new Collection<SlotEntity>(this);
}
