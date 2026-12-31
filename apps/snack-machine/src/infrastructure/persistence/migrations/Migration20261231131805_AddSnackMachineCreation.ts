import { Migration } from '@mikro-orm/migrations';

export class Migration20261231131805_AddSnackMachineCreation extends Migration {

  override name = 'Migration20261231131805_AddSnackMachineCreation';

  override up(): void | Promise<void> {
    this.addSql(`create table "snack_machine_creation" ("operation_id" uuid not null, "snack_machine_id" uuid not null, primary key ("operation_id"));`);
    this.addSql(`create index "snack_machine_creation_snack_machine_id_index" on "snack_machine_creation" ("snack_machine_id");`);

    this.addSql(`alter table "snack_machine_creation" add constraint "snack_machine_creation_snack_machine_id_foreign" foreign key ("snack_machine_id") references "snack_machine" ("id") on delete cascade deferrable initially deferred;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "snack_machine_creation" cascade;`);
  }

}
