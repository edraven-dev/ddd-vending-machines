import { AggregateType, EventType } from '@vending-machines/events';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { INCOMING_EXCHANGE_NAME } from '../../../../../libs/events/src/lib/amqp/constants';
import { Inspector } from '../../../../../libs/events/src/test/integration/support/broker';
import { startApp } from '../../../../../tools/vitest/start-app';

describe('The built app once it runs', () => {
  const event = {
    eventId: randomUUIDv7(),
    eventType: EventType.MoneyTaken,
    schemaVersion: 1,
    timestamp: new Date(),
    aggregateId: randomUUIDv7(),
    aggregateType: AggregateType.Atm,
    payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
  };

  it('should pass an event on to a page, without a span for its stream, and not wait for the page on SIGTERM', async () => {
    let received: Promise<string> | undefined;

    const { checks, exitCode, entries, spans, metrics } = await startApp({}, async (app) => {
      const open = (aggregateIds: string) =>
        fetch(`${app.url}/api/event-streams?aggregateIds=${aggregateIds}`, {
          headers: { accept: 'text/event-stream' },
        });
      expect((await open('not-an-id')).status).toBe(400);
      received = (await open(event.aggregateId)).text();
      const inspector = await Inspector.open(app.vhost);
      await inspector.publish(INCOMING_EXCHANGE_NAME, `event.${event.eventType}`, EJSON.stringify(event));
      await inspector.close();
    });

    expect(checks).toEqual(['rabbitmq']);
    expect(exitCode).toBe(0);
    await expect(received).resolves.toContain(
      `data: {"eventType":"atm.money-taken","aggregateId":"${event.aggregateId}"}`,
    );
    expect(spans).toEqual([]);
    expect(metrics.keys()).toContain('nodejs.eventloop.utilization');
    expect(entries.filter(({ level }) => level === 'warn')).toEqual([]);
  });
});
