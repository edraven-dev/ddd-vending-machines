import { Migration } from '@mikro-orm/migrations';

export class Migration20261231121733_AddNumber extends Migration {

  override name = 'Migration20261231121733_AddNumber';

  override up(): void | Promise<void> {
    this.addSql(`alter table "snack_machine" add "number" int generated always as identity not null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "snack_machine" drop column "number";`);
  }

}
