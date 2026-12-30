import type { EntityManager } from '@mikro-orm/postgresql';
import { Logger } from '@nestjs/common';
import { recordGauges } from '../../../../../../tools/vitest/record-gauges';
import { CashMoveMetrics } from '../../../infrastructure/persistence/cash-move-metrics';

describe('CashMoveMetrics', () => {
  const measureGauges = recordGauges();

  it('should measure nothing and log a warning while the query fails', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const em = { execute: vi.fn<EntityManager['execute']>().mockRejectedValue(new Error('connect ECONNREFUSED')) };
    new CashMoveMetrics(em as unknown as EntityManager, new Logger()).onApplicationBootstrap();

    await expect(measureGauges()).resolves.toEqual({});

    expect(warn).toHaveBeenCalledExactlyOnceWith('Measuring the cash moves failed: Error: connect ECONNREFUSED');
  });
});
