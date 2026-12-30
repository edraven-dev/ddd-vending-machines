import { EntityManager } from '@mikro-orm/postgresql';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { metrics } from '@opentelemetry/api';
import { messageOf } from '../amqp/amqp.util';

interface Backlog {
  pending: number;
  refused: number;
  oldestAge: number;
}

const BACKLOG = `
  select count(*)::int as "pending",
    count(retry_at)::int as "refused",
    coalesce(extract(epoch from now() - min(occurred_at)), 0)::float as "oldestAge"
  from outbox`;

/** Measures the outbox on every export. All replicas of an app report the same numbers. */
@Injectable()
export class OutboxMetrics implements OnApplicationBootstrap {
  constructor(
    private readonly em: EntityManager,
    private readonly logger: Logger,
  ) {}

  onApplicationBootstrap(): void {
    const meter = metrics.getMeter('events');
    const pending = meter.createObservableGauge('outbox.events.pending', {
      description: 'Events that wait in the outbox',
      unit: '{event}',
    });
    const refused = meter.createObservableGauge('outbox.events.refused', {
      description: 'Waiting events that the broker has refused',
      unit: '{event}',
    });
    const oldestAge = meter.createObservableGauge('outbox.events.oldest_age', {
      description: 'Age of the oldest waiting event',
      unit: 's',
    });

    meter.addBatchObservableCallback(
      async (result) => {
        try {
          const backlog = await this.em.execute<Backlog>(BACKLOG, [], 'get');
          result.observe(pending, backlog.pending);
          result.observe(refused, backlog.refused);
          result.observe(oldestAge, backlog.oldestAge);
        } catch (error) {
          this.logger.warn(`Measuring the outbox failed: ${messageOf(error)}`);
        }
      },
      [pending, refused, oldestAge],
    );
  }
}
