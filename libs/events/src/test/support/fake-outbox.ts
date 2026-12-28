import type {
  EventSubscriber,
  FilterQuery,
  FindOptions,
  ForkOptions,
  SessionContext,
  TransactionOptions,
} from '@mikro-orm/core';
import type { OutboxRecord } from '../../lib/outbox/outbox-message';
import { OutboxEntity } from '../../lib/outbox/outbox.entity';

export interface PositionFilter {
  readonly position: { readonly $in: readonly bigint[] };
}

export interface FakeBatchEntityManager {
  find(
    entityName: typeof OutboxEntity,
    where: FilterQuery<OutboxEntity>,
    options: FindOptions<OutboxEntity>,
  ): Promise<OutboxEntity[]>;
  nativeDelete(entityName: typeof OutboxEntity, where: PositionFilter): Promise<number>;
  nativeUpdate(entityName: typeof OutboxEntity, where: PositionFilter, data: { retryAt: Date }): Promise<number>;
}

export type BatchWork = (em: FakeBatchEntityManager) => Promise<unknown>;

const dueSince = ({ retryAt }: OutboxEntity): number => retryAt?.getTime() ?? Number.MIN_SAFE_INTEGER;

export const anOutboxRow = (position: number, record: Partial<OutboxRecord> = {}): OutboxEntity => {
  const eventId = `019b0000-0000-7000-8000-${String(position).padStart(12, '0')}`;
  return Object.assign(new OutboxEntity(), {
    position: BigInt(position),
    eventId,
    eventType: 'atm.created',
    occurredAt: new Date(Date.UTC(2026, 11, 9, 10)),
    content: JSON.stringify({ eventId }),
    retryAt: null,
    traceContext: null,
    ...record,
  });
};

export class FakeOutboxTable {
  readonly rows: OutboxEntity[] = [];
  readonly statements: string[] = [];
  readonly batchStarts: number[] = [];
  readonly subscribers: EventSubscriber[] = [];

  readonly find = vi.fn<FakeBatchEntityManager['find']>(async (_entityName, _where, { limit }) => {
    this.statements.push('select');
    return this.rows
      .filter((row) => dueSince(row) <= Date.now())
      .toSorted((first, second) => dueSince(first) - dueSince(second) || Number(first.position - second.position))
      .slice(0, limit);
  });

  readonly nativeDelete = vi.fn<FakeBatchEntityManager['nativeDelete']>(
    async (_entityName, { position: { $in: positions } }) => {
      this.statements.push(`delete ${positions.join(', ')}`);
      const kept = this.rows.filter(({ position }) => !positions.includes(position));
      const deleted = this.rows.length - kept.length;
      this.rows.splice(0, this.rows.length, ...kept);
      return deleted;
    },
  );

  readonly nativeUpdate = vi.fn<FakeBatchEntityManager['nativeUpdate']>(
    async (_entityName, { position: { $in: positions } }, { retryAt }) => {
      this.statements.push(`retry ${positions.join(', ')} at ${retryAt.getTime()}`);
      const updated = this.rows.filter(({ position }) => positions.includes(position));
      for (const row of updated) {
        row.retryAt = retryAt;
      }
      return updated.length;
    },
  );

  readonly setSessionContext = vi.fn<(context: SessionContext) => void>();

  readonly transactional = vi.fn<(work: BatchWork, options: TransactionOptions) => Promise<unknown>>(async (work) => {
    this.statements.push('begin');
    try {
      const result = await work({ find: this.find, nativeDelete: this.nativeDelete, nativeUpdate: this.nativeUpdate });
      this.statements.push('commit');
      return result;
    } catch (error) {
      this.statements.push('rollback');
      throw error;
    }
  });

  readonly fork = vi.fn<(options: ForkOptions) => Pick<FakeOutboxTable, 'setSessionContext' | 'transactional'>>(() => {
    this.batchStarts.push(Date.now());
    return { setSessionContext: this.setSessionContext, transactional: this.transactional };
  });

  readonly registerSubscriber = vi.fn<(subscriber: EventSubscriber) => void>((subscriber) => {
    this.subscribers.push(subscriber);
  });

  readonly orm = {
    em: {
      fork: this.fork,
      getEventManager: () => ({ registerSubscriber: this.registerSubscriber }),
    },
  };

  get positions(): bigint[] {
    return this.rows.map(({ position }) => position);
  }

  insert(...positions: number[]): OutboxEntity[] {
    const rows = positions.map((position) => anOutboxRow(position));
    this.rows.push(...rows);
    return rows;
  }
}
