import { type EntityManager, LockMode, MikroORM } from '@mikro-orm/core';
import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { closeWithin } from '@vending-machines/shared/shutdown';
import { AmqpService } from '../amqp/amqp.service';
import { messageOf } from '../amqp/amqp.util';
import { PublishRefusedError } from '../amqp/publish-refused.error';
import { toOutboxMessage } from './outbox-message';
import { OUTBOX_RELAY_OPTIONS, type OutboxRelayOptions } from './outbox-relay.options';
import { OutboxWakeSubscriber } from './outbox-wake.subscriber';
import { OutboxEntity } from './outbox.entity';

const SILENT = { enabled: false };
const REFUSAL_WARNING_INTERVAL_MS = 5 * 60_000;

interface BatchResult {
  readonly size: number;
  readonly refusal?: string;
  readonly failure?: string;
}

interface Sleep {
  readonly wakeable: boolean;
  readonly end: () => void;
}

export type BatchEntityManager = Pick<EntityManager, 'find' | 'nativeDelete' | 'nativeUpdate'>;

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private running: Promise<void> | undefined;
  private stopping = false;
  private wakeRequested = false;
  private failures = 0;
  private nextRefusalWarningAt = 0;
  private sleep: Sleep | undefined;

  constructor(
    @Inject(OUTBOX_RELAY_OPTIONS) private readonly options: OutboxRelayOptions,
    private readonly orm: MikroORM,
    private readonly amqpService: AmqpService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.running !== undefined || this.stopping) {
      return;
    }
    this.orm.em.getEventManager().registerSubscriber(new OutboxWakeSubscriber(() => this.wake()));
    this.running = this.run().catch((error: unknown) => {
      Logger.error(`The outbox relay stopped: ${messageOf(error)}`, OutboxRelay.name);
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    this.sleep?.end();
    await closeWithin(this.options.shutdownTimeoutMs, this.running, 'outbox relay', OutboxRelay.name);
  }

  wake(): void {
    this.wakeRequested = true;
    if (this.sleep?.wakeable) {
      this.sleep.end();
    }
  }

  private async run(): Promise<void> {
    while (!this.stopping) {
      this.wakeRequested = false;
      const { size, failure } = await this.relayBatch();
      if (failure !== undefined) {
        await this.pause(this.retryDelayMs(), false);
      } else if (size < this.options.batchSize && !this.wakeRequested) {
        await this.pause(this.options.pollIntervalMs, true);
      }
    }
  }

  private async relayBatch(): Promise<BatchResult> {
    let result: BatchResult;
    try {
      const fork = this.orm.em.fork({ freshEventManager: true });
      fork.setSessionContext({ variables: { transaction_timeout: 0 } });
      result = await fork.transactional((em) => this.publishBatch(em), { loggerContext: SILENT });
    } catch (error) {
      result = { size: 0, failure: messageOf(error) };
    }
    this.reportRefusal(result.refusal);
    this.report(result.failure);
    return result;
  }

  private async publishBatch(em: BatchEntityManager): Promise<BatchResult> {
    const rows = await em.find(
      OutboxEntity,
      { $or: [{ retryAt: null }, { retryAt: { $lte: new Date() } }] },
      {
        orderBy: [{ retryAt: 'asc nulls first' }, { position: 'asc' }],
        limit: this.options.batchSize,
        lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE,
      },
    );
    const results = await Promise.allSettled(rows.map((row) => this.publish(row)));
    const confirmed = rows.filter((_row, index) => results[index].status === 'fulfilled');
    const rejected = results.flatMap((result, index) =>
      result.status === 'rejected' ? [{ position: rows[index].position, reason: result.reason }] : [],
    );
    const refused = rejected.filter(({ reason }) => reason instanceof PublishRefusedError);
    const failed = rejected.filter(({ reason }) => !(reason instanceof PublishRefusedError));
    if (confirmed.length > 0) {
      await em.nativeDelete(OutboxEntity, { position: { $in: confirmed.map(({ position }) => position) } });
    }
    if (refused.length > 0) {
      await em.nativeUpdate(
        OutboxEntity,
        { position: { $in: refused.map(({ position }) => position) } },
        { retryAt: new Date(Date.now() + this.options.maxRetryDelayMs) },
      );
    }
    return {
      size: rows.length,
      refusal:
        refused.length === 0
          ? undefined
          : `The broker refused ${refused.length} of ${rows.length} events, retrying them in ${this.options.maxRetryDelayMs} ms: ${messageOf(refused[0].reason)}`,
      failure:
        failed.length === 0
          ? undefined
          : `${failed.length} of ${rows.length} events were not published: ${messageOf(failed[0].reason)}`,
    };
  }

  private async publish(row: OutboxEntity): Promise<void> {
    const { routingKey, content, properties } = toOutboxMessage(row);
    await this.amqpService.publish(routingKey, content, properties);
  }

  private reportRefusal(refusal: string | undefined): void {
    if (refusal === undefined || Date.now() < this.nextRefusalWarningAt) {
      return;
    }
    this.nextRefusalWarningAt = Date.now() + REFUSAL_WARNING_INTERVAL_MS;
    Logger.warn(refusal, OutboxRelay.name);
  }

  private report(failure: string | undefined): void {
    if (failure === undefined) {
      if (this.failures > 0) {
        Logger.log(
          `Relaying the outbox works again after ${this.failures} failed ${this.failures === 1 ? 'attempt' : 'attempts'}`,
          OutboxRelay.name,
        );
      }
      this.failures = 0;
      return;
    }
    this.failures += 1;
    if (this.failures === 1 || this.failures % 10 === 0) {
      Logger.warn(
        `Relaying the outbox failed (attempt ${this.failures}), retrying in ${this.retryDelayMs()} ms: ${failure}`,
        OutboxRelay.name,
      );
    }
  }

  private retryDelayMs(): number {
    return Math.min(this.options.pollIntervalMs * 2 ** (this.failures - 1), this.options.maxRetryDelayMs);
  }

  private pause(ms: number, wakeable: boolean): Promise<void> {
    if (this.stopping) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.sleep?.end(), ms);
      timer.unref();
      this.sleep = {
        wakeable,
        end: () => {
          clearTimeout(timer);
          this.sleep = undefined;
          resolve();
        },
      };
    });
  }
}
