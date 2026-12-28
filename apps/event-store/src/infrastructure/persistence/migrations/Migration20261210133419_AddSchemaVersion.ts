import { Migration } from '@mikro-orm/migrations';

export class Migration20261210133419_AddSchemaVersion extends Migration {

  override name = 'Migration20261210133419_AddSchemaVersion';

  override up(): void | Promise<void> {
    this.addSql(`alter table "event_store" add "schema_version" int not null default 1;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "event_store" drop column "schema_version";`);
  }

}
