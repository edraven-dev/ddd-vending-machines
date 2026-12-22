import { Migration } from '@mikro-orm/migrations';

export class Migration20261210123922_AddInboxProcessedAtIndex extends Migration {

  override name = 'Migration20261210123922_AddInboxProcessedAtIndex';

  override up(): void | Promise<void> {
    this.addSql(`create index "inbox_processed_at_index" on "inbox" ("processed_at");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "inbox_processed_at_index";`);
  }

}
