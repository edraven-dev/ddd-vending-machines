import { Migration } from '@mikro-orm/migrations';

export class Migration20261231115726_AddPendingMachinesAndNumbers extends Migration {

  override name = 'Migration20261231115726_AddPendingMachinesAndNumbers';

  override up(): void | Promise<void> {
    this.addSql(`alter table "head_office" add "pending_atm_id" uuid null, add "pending_snack_machine_id" uuid null;`);

    this.addSql(`alter table "head_office_atm" add "number" int not null default 1;`);

    this.addSql(`alter table "head_office_snack_machine" add "number" int not null default 1;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "head_office" drop column "pending_atm_id", drop column "pending_snack_machine_id";`);

    this.addSql(`alter table "head_office_atm" drop column "number";`);

    this.addSql(`alter table "head_office_snack_machine" drop column "number";`);
  }

}
