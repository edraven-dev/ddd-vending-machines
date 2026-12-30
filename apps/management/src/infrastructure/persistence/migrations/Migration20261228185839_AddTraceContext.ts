import { Migration } from '@mikro-orm/migrations';

export class Migration20261228185839_AddTraceContext extends Migration {

  override name = 'Migration20261228185839_AddTraceContext';

  override up(): void | Promise<void> {
    this.addSql(`alter table "cash_move" add "trace_context" jsonb null;`);

    this.addSql(`alter table "outbox" add "trace_context" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "cash_move" drop column "trace_context";`);

    this.addSql(`alter table "outbox" drop column "trace_context";`);
  }

}
