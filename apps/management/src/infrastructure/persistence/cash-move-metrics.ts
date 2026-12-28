import { EntityManager } from '@mikro-orm/postgresql';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { metrics } from '@opentelemetry/api';

interface Moves {
  inFlight: number;
  maxAttempts: number;
}

const MOVES = `
  select count(*)::int as "inFlight",
    coalesce(max(attempts), 0) as "maxAttempts"
  from cash_move`;

/** Measures the cash moves on every export. All replicas report the same numbers. */
@Injectable()
export class CashMoveMetrics implements OnApplicationBootstrap {
  constructor(
    private readonly em: EntityManager,
    private readonly logger: Logger,
  ) {}

  onApplicationBootstrap(): void {
    const meter = metrics.getMeter('management');
    const inFlight = meter.createObservableGauge('cash_moves.in_flight', {
      description: 'Cash moves that have not ended',
      unit: '{move}',
    });
    const maxAttempts = meter.createObservableGauge('cash_moves.max_attempts', {
      description: 'Attempts of the cash move that was tried most often',
      unit: '{attempt}',
    });

    meter.addBatchObservableCallback(
      async (result) => {
        try {
          const moves = await this.em.execute<Moves>(MOVES, [], 'get');
          result.observe(inFlight, moves.inFlight);
          result.observe(maxAttempts, moves.maxAttempts);
        } catch (error) {
          this.logger.warn(`Measuring the cash moves failed: ${String(error)}`);
        }
      },
      [inFlight, maxAttempts],
    );
  }
}
