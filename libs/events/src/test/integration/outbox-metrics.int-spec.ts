import { MikroORM } from '@mikro-orm/postgresql';
import { Logger } from '@nestjs/common';
import { randomUUIDv7 } from 'node:crypto';
import { recordGauges } from '../../../../../tools/vitest/record-gauges';
import { OutboxMetrics } from '../../lib/outbox/outbox-metrics';
import { OutboxEntity } from '../../lib/outbox/outbox.entity';
import { databaseOptions } from './support/database';
import { OUTBOX_TEST_ENTITIES, resetDatabase } from './support/outbox-app';

describe('Measuring the outbox', () => {
  const measureGauges = recordGauges();
  let orm: MikroORM;

  const eventFrom = (secondsAgo: number, retryAt: Date | null = null) => ({
    eventId: randomUUIDv7(),
    eventType: 'atm.created',
    occurredAt: new Date(Date.now() - secondsAgo * 1_000),
    content: '{}',
    retryAt,
  });

  beforeAll(async () => {
    await resetDatabase();
    orm = await MikroORM.init(databaseOptions({ entities: OUTBOX_TEST_ENTITIES }));
    new OutboxMetrics(orm.em, new Logger()).onApplicationBootstrap();
  });

  afterAll(async () => {
    await orm.close();
  });

  it('should measure an empty outbox as 0', async () => {
    await expect(measureGauges()).resolves.toEqual({
      'outbox.events.pending': 0,
      'outbox.events.refused': 0,
      'outbox.events.oldest_age': 0,
    });
  });

  it('should measure how many events wait, how many of them were refused and the age of the oldest', async () => {
    await orm.em.fork().insertMany(OutboxEntity, [eventFrom(60), eventFrom(3_600, new Date()), eventFrom(0)]);

    await expect(measureGauges()).resolves.toEqual({
      'outbox.events.pending': 3,
      'outbox.events.refused': 1,
      'outbox.events.oldest_age': expect.closeTo(3_600, -1),
    });
  });
});
