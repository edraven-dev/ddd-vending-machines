import { ChangeSetType, type EventSubscriber, MikroORM } from '@mikro-orm/core';
import { Injectable, Logger } from '@nestjs/common';
import { messageOf } from '../amqp/amqp.util';
import { OutboxRelay } from './outbox-relay';
import { OutboxEntity } from './outbox.entity';

export interface FlushArgs {
  readonly em: object;
  readonly uow: { getChangeSets(): readonly { readonly type: ChangeSetType; readonly entity: unknown }[] };
}

export interface TransactionArgs {
  readonly em: object;
  readonly transaction?: { readonly savepointName?: string };
}

@Injectable()
export class OutboxWakeSubscriber implements EventSubscriber {
  private readonly flushedOutbox = new WeakSet<object>();

  constructor(
    orm: MikroORM,
    private readonly relay: OutboxRelay,
    private readonly logger: Logger,
  ) {
    orm.em.getEventManager().registerSubscriber(this);
  }

  onFlush({ em, uow }: FlushArgs): void {
    if (
      uow.getChangeSets().some(({ type, entity }) => type === ChangeSetType.CREATE && entity instanceof OutboxEntity)
    ) {
      this.flushedOutbox.add(em);
    }
  }

  afterTransactionCommit({ em, transaction }: TransactionArgs): void {
    if (transaction?.savepointName !== undefined || !this.flushedOutbox.delete(em)) {
      return;
    }
    try {
      this.relay.wake();
    } catch (error) {
      this.logger.error(`Waking the outbox relay failed: ${messageOf(error)}`);
    }
  }

  afterTransactionRollback({ em }: TransactionArgs): void {
    this.flushedOutbox.delete(em);
  }
}
