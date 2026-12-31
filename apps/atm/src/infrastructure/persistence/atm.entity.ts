import { BaseEntity, type Opt } from '@mikro-orm/core';
import { Embedded, Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { MoneyEmbeddable } from '@vending-machines/shared/database';

@Entity({ tableName: 'atm' })
export default class AtmEntity extends BaseEntity {
  @PrimaryKey({ type: 'uuid' })
  id!: string;

  // Postgres counts the ATMs and accepts no other number
  @Property({ type: 'int', generated: 'identity' })
  number!: Opt<number>;

  @Property({ type: 'varchar', length: 255 })
  moneyCharged!: string;

  @Embedded(() => MoneyEmbeddable)
  money!: MoneyEmbeddable;
}
