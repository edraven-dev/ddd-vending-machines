import { EntityManager, raw } from '@mikro-orm/postgresql';
import { Injectable } from '@nestjs/common';
import type { Inbox } from '../application/inbox';
import { InboxEntity } from './inbox.entity';

@Injectable()
export class MikroOrmInbox implements Inbox {
  constructor(private readonly em: EntityManager) {}

  async tryRecord(consumer: string, eventId: string): Promise<boolean> {
    const { affectedRows } = await this.em
      .createQueryBuilder(InboxEntity)
      .insert({ consumer, eventId })
      .onConflict(['consumer', 'eventId'])
      .ignore()
      .execute('run');

    return affectedRows === 1;
  }

  async prune(olderThan: Date, limit: number): Promise<number> {
    const oldest = this.em
      .createQueryBuilder(InboxEntity)
      .select(raw('ctid'))
      .where({ processedAt: { $lt: olderThan } })
      .orderBy({ processedAt: 'asc' })
      .limit(limit);
    const { affectedRows } = await this.em
      .createQueryBuilder(InboxEntity)
      .delete({ [raw('ctid')]: { $in: oldest } })
      .execute('run');

    return affectedRows;
  }
}
