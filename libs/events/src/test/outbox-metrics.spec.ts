import type { EntityManager } from '@mikro-orm/postgresql';
import { Logger } from '@nestjs/common';
import { recordGauges } from '../../../../tools/vitest/record-gauges';
import { OutboxMetrics } from '../lib/outbox/outbox-metrics';

describe('OutboxMetrics', () => {
  const measureGauges = recordGauges();

  it('should measure nothing and log a warning while the query fails', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const em = { execute: vi.fn<EntityManager['execute']>().mockRejectedValue(new Error('connect ECONNREFUSED')) };
    new OutboxMetrics(em as unknown as EntityManager, new Logger()).onApplicationBootstrap();

    await expect(measureGauges()).resolves.toEqual({});

    expect(warn).toHaveBeenCalledExactlyOnceWith('Measuring the outbox failed: connect ECONNREFUSED');
  });
});
