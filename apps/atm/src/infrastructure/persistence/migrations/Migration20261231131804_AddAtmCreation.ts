import { Migration } from '@mikro-orm/migrations';

export class Migration20261231131804_AddAtmCreation extends Migration {

  override name = 'Migration20261231131804_AddAtmCreation';

  override up(): void | Promise<void> {
    this.addSql(`create table "atm_creation" ("operation_id" uuid not null, "atm_id" uuid not null, primary key ("operation_id"));`);
    this.addSql(`create index "atm_creation_atm_id_index" on "atm_creation" ("atm_id");`);

    this.addSql(`alter table "atm_creation" add constraint "atm_creation_atm_id_foreign" foreign key ("atm_id") references "atm" ("id") on delete cascade deferrable initially deferred;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "atm_creation" cascade;`);
  }

}
