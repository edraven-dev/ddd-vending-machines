import { Migration } from '@mikro-orm/migrations';

export class Migration20261209163848_AddOutbox extends Migration {

  override name = 'Migration20261209163848_AddOutbox';

  override up(): void | Promise<void> {
    this.addSql(`create table "outbox" ("position" bigserial primary key, "event_id" uuid not null, "event_type" varchar(255) not null, "occurred_at" timestamptz not null, "content" text not null);`);
    this.addSql(`alter table "outbox" add constraint "outbox_event_id_unique" unique ("event_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "outbox" cascade;`);
  }

}
