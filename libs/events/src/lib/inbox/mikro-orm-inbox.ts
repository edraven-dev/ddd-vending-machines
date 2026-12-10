import { EntityManager } from '@mikro-orm/postgresql';
import { Injectable } from '@nestjs/common';
import type { Inbox } from './inbox';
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

  async prune(olderThan: Date): Promise<number> {
    return this.em.nativeDelete(InboxEntity, { processedAt: { $lt: olderThan } });
  }
}
