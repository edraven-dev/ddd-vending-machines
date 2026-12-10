import { PrimaryKeyProp } from '@mikro-orm/core';
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

@Entity({ tableName: 'outbox' })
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
}
