import { BaseEntity, type Rel } from '@mikro-orm/core';
import { Embedded, Entity, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { MoneyEmbeddable, type TraceContext } from '@vending-machines/shared/database';
import type { CashMoveKind } from '../../domain/cash-move';
import HeadOfficeEntity from './head-office.entity';

@Entity({ tableName: 'cash_move' })
export default class CashMoveEntity extends BaseEntity {
  @PrimaryKey({ type: 'uuid' })
  id!: string;

  @Property({ type: 'varchar', length: 255 })
  kind!: CashMoveKind;

  @ManyToOne(() => HeadOfficeEntity, { deleteRule: 'cascade' })
  headOffice!: Rel<HeadOfficeEntity>;

  @Property({ type: 'uuid' })
  machineId!: string;

  @Embedded(() => MoneyEmbeddable)
  money!: MoneyEmbeddable;

  @Property({ type: 'int', default: 0 })
  attempts!: number;

  @Index()
  @Property({ type: 'datetime' })
  lastAttemptAt!: Date;

  @Property({ type: 'jsonb', nullable: true })
  traceContext?: TraceContext | null;
}
