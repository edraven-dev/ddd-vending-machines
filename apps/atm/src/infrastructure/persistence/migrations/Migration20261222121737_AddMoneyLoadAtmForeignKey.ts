import { Migration } from '@mikro-orm/migrations';

export class Migration20261222121737_AddMoneyLoadAtmForeignKey extends Migration {

  override name = 'Migration20261222121737_AddMoneyLoadAtmForeignKey';

  override up(): void | Promise<void> {
    this.addSql(`delete from "money_load" where not exists (select 1 from "atm" where "atm"."id" = "money_load"."atm_id");`);

    this.addSql(`alter table "money_load" add constraint "money_load_atm_id_foreign" foreign key ("atm_id") references "atm" ("id") on delete cascade;`);
    this.addSql(`create index "money_load_atm_id_index" on "money_load" ("atm_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "money_load" drop constraint "money_load_atm_id_foreign";`);

    this.addSql(`drop index "money_load_atm_id_index";`);
  }

}
