import { Migration } from '@mikro-orm/migrations';

export class Migration20261210144000_AddMoneyLoad extends Migration {

  override name = 'Migration20261210144000_AddMoneyLoad';

  override up(): void | Promise<void> {
    this.addSql(`create table "money_load" ("operation_id" uuid not null, "atm_id" uuid not null, "loaded_at" timestamptz not null default current_timestamp, primary key ("operation_id"));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "money_load" cascade;`);
  }

}
