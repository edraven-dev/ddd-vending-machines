import { type EntityManager, LockMode, MikroORM } from '@mikro-orm/core';
import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AmqpService } from '../amqp/amqp.service';
import { messageOf } from '../amqp/amqp.util';
import { toOutboxMessage } from './outbox-message';
import { OUTBOX_RELAY_OPTIONS, type OutboxRelayOptions } from './outbox-relay.options';
import { OutboxWakeSubscriber } from './outbox-wake.subscriber';
import { OutboxEntity } from './outbox.entity';

const SILENT = { enabled: false };

interface BatchResult {
  readonly size: number;
  readonly failure: string | undefined;
}

interface Sleep {
  readonly wakeable: boolean;
  readonly end: () => void;
}

export type BatchEntityManager = Pick<EntityManager, 'find' | 'nativeDelete'>;

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private running: Promise<void> | undefined;
  private stopping = false;
  private wakeRequested = false;
  private failures = 0;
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
    await this.running;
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
      result = await this.orm.em
        .fork({ freshEventManager: true })
        .transactional((em) => this.publishBatch(em), { loggerContext: SILENT });
    } catch (error) {
      result = { size: 0, failure: messageOf(error) };
    }
    this.report(result.failure);
    return result;
  }

  private async publishBatch(em: BatchEntityManager): Promise<BatchResult> {
    const rows = await em.find(
      OutboxEntity,
      {},
      { orderBy: { position: 'asc' }, limit: this.options.batchSize, lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE },
    );
    const results = await Promise.allSettled(rows.map((row) => this.publish(row)));
    const confirmed = rows.filter((_row, index) => results[index].status === 'fulfilled');
    if (confirmed.length > 0) {
      await em.nativeDelete(OutboxEntity, { position: { $in: confirmed.map(({ position }) => position) } });
    }
    const [rejection] = results.filter((result) => result.status === 'rejected');
    return {
      size: rows.length,
      failure:
        rejection === undefined
          ? undefined
          : `${rows.length - confirmed.length} of ${rows.length} events were not published: ${messageOf(rejection.reason)}`,
    };
  }

  private async publish(row: OutboxEntity): Promise<void> {
    const { routingKey, content, properties } = toOutboxMessage(row);
    await this.amqpService.publish(routingKey, content, properties);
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
