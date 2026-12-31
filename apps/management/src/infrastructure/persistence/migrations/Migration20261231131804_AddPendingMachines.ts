import { Migration } from '@mikro-orm/migrations';

export class Migration20261231131804_AddPendingMachines extends Migration {

  override name = 'Migration20261231131804_AddPendingMachines';

  override up(): void | Promise<void> {
    this.addSql(`alter table "head_office" add "pending_atm_operation_id" uuid null, add "pending_snack_machine_operation_id" uuid null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "head_office" drop column "pending_atm_operation_id", drop column "pending_snack_machine_operation_id";`);
  }

}
