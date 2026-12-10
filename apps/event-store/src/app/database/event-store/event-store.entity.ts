import { BaseEntity } from '@mikro-orm/core';
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

@Entity({ tableName: 'event_store' })
export default class EventStoreEntity extends BaseEntity {
  @PrimaryKey({ type: 'uuid' })
  event_id!: string;

  @Property({ type: 'varchar', length: 255 })
  event_type!: string;

  @Property({ type: 'int', default: 1 })
  schema_version!: number;

  @Property({ type: 'uuid' })
  aggregate_id!: string;

  @Property({ type: 'varchar', length: 255 })
  aggregate_type!: string;

  @Property({ type: 'jsonb' })
  payload!: unknown;

  @Property({ type: 'timestamp with time zone', defaultRaw: 'CURRENT_TIMESTAMP' })
  timestamp: Date = new Date();
}
