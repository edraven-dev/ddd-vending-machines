import { EntityManager } from '@mikro-orm/core';
import { Injectable } from '@nestjs/common';
import { currentTrace } from '@vending-machines/shared/database';
import type { Outbox } from './outbox';
import { toOutboxRecord } from './outbox-message';
import { OutboxEntity } from './outbox.entity';

@Injectable()
export class MikroOrmOutbox implements Outbox {
  constructor(private readonly em: EntityManager) {}

  persist(events: readonly object[]): void {
    const records = events.map((event) => toOutboxRecord(event));
    const traceContext = currentTrace();
    for (const record of records) {
      this.em.create(OutboxEntity, { ...record, traceContext }, { persist: true });
    }
  }
}
