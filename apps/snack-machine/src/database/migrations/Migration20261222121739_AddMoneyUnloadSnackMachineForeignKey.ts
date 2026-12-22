import { Migration } from '@mikro-orm/migrations';

export class Migration20261222121739_AddMoneyUnloadSnackMachineForeignKey extends Migration {

  override name = 'Migration20261222121739_AddMoneyUnloadSnackMachineForeignKey';

  override up(): void | Promise<void> {
    this.addSql(`delete from "money_unload" where not exists (select 1 from "snack_machine" where "snack_machine"."id" = "money_unload"."snack_machine_id");`);

    this.addSql(`alter table "money_unload" add constraint "money_unload_snack_machine_id_foreign" foreign key ("snack_machine_id") references "snack_machine" ("id") on delete cascade;`);
    this.addSql(`create index "money_unload_snack_machine_id_index" on "money_unload" ("snack_machine_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "money_unload" drop constraint "money_unload_snack_machine_id_foreign";`);

    this.addSql(`drop index "money_unload_snack_machine_id_index";`);
  }

}
