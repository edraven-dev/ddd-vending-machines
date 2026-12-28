import { Migration } from '@mikro-orm/migrations';

export class Migration20261210144131_AddMoneyUnload extends Migration {

  override name = 'Migration20261210144131_AddMoneyUnload';

  override up(): void | Promise<void> {
    this.addSql(`create table "money_unload" ("operation_id" uuid not null, "snack_machine_id" uuid not null, "money_one_cent_count" int not null, "money_ten_cent_count" int not null, "money_quarter_count" int not null, "money_one_dollar_count" int not null, "money_five_dollar_count" int not null, "money_twenty_dollar_count" int not null, "unloaded_at" timestamptz not null default current_timestamp, primary key ("operation_id"));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "money_unload" cascade;`);
  }

}
