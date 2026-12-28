import { Migration } from '@mikro-orm/migrations';

export class Migration20261222144423_AddOutboxRetryAt extends Migration {

  override name = 'Migration20261222144423_AddOutboxRetryAt';

  override up(): void | Promise<void> {
    this.addSql(`alter table "outbox" add "retry_at" timestamptz null;`);
    this.addSql(`create index "outbox_retry_at_position_index" on "outbox" ("retry_at" nulls FIRST, "position");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "outbox_retry_at_position_index";`);
    this.addSql(`alter table "outbox" drop column "retry_at";`);
  }

}
