import { Migration } from '@mikro-orm/migrations';

export class Migration20261231115726_AddNumber extends Migration {

  override name = 'Migration20261231115726_AddNumber';

  override up(): void | Promise<void> {
    this.addSql(`alter table "snack_machine" add "number" int not null default 1;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "snack_machine" drop column "number";`);
  }

}
