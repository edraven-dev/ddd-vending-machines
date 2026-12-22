import { Migration } from '@mikro-orm/migrations';

export class Migration20261210144402_AddCashMove extends Migration {

  override name = 'Migration20261210144402_AddCashMove';

  override up(): void | Promise<void> {
    this.addSql(`create table "cash_move" ("id" uuid not null, "kind" varchar(255) not null, "head_office_id" uuid not null, "machine_id" uuid not null, "money_one_cent_count" int not null, "money_ten_cent_count" int not null, "money_quarter_count" int not null, "money_one_dollar_count" int not null, "money_five_dollar_count" int not null, "money_twenty_dollar_count" int not null, "attempts" int not null default 0, "last_attempt_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "cash_move_last_attempt_at_index" on "cash_move" ("last_attempt_at");`);

    this.addSql(`alter table "cash_move" add constraint "cash_move_head_office_id_foreign" foreign key ("head_office_id") references "head_office" ("id") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "cash_move" cascade;`);
  }

}
