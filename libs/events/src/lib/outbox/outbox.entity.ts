import { PrimaryKeyProp } from '@mikro-orm/core';
import { Entity, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import type { TraceContext } from '@vending-machines/shared/database';

@Entity({ tableName: 'outbox' })
@Index({ columns: [{ name: 'retryAt', nulls: 'first' }, { name: 'position' }] })
export class OutboxEntity {
  [PrimaryKeyProp]?: 'position';

  @PrimaryKey({ type: 'bigint' })
  position!: bigint;

  @Property({ type: 'uuid', unique: true })
  eventId!: string;

  @Property({ type: 'varchar', length: 255 })
  eventType!: string;

  @Property({ type: 'timestamptz' })
  occurredAt!: Date;

  @Property({ type: 'text' })
  content!: string;

  @Property({ type: 'timestamptz', nullable: true })
  retryAt!: Date | null;

  @Property({ type: 'jsonb', nullable: true })
  traceContext?: TraceContext | null;
}
