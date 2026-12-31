import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { AggregateType, EventType } from '@vending-machines/events';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { EXCHANGE_NAME } from '../../../../../libs/events/src/lib/amqp/constants';
import { Inspector } from '../../../../../libs/events/src/test/integration/support/broker';
import { startApp } from '../../../../../tools/vitest/start-app';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const PARENT_SPAN_ID = 'b7ad6b7169203331';

describe('The built app once it runs', () => {
  const event = {
    eventId: randomUUIDv7(),
    eventType: EventType.BalanceChanged,
    schemaVersion: 1,
    timestamp: new Date(),
    aggregateId: randomUUIDv7(),
    aggregateType: AggregateType.Atm,
    payload: { delta: '0.01' },
  };

  it('should store an event in the trace that published it, log a message that is no event and end with code 0 on SIGTERM', async () => {
    const errorsIn = (entries: Record<string, unknown>[]) => entries.filter(({ level }) => level === 'error');

    const { exitCode, entries, spans, metrics } = await startApp({}, async (app) => {
      const inspector = await Inspector.open(app.vhost);
      await inspector.publish(EXCHANGE_NAME, `event.${event.eventType}`, EJSON.stringify(event), {
        headers: { traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01` },
      });
      await inspector.publish(EXCHANGE_NAME, `event.${event.eventType}`, 'no event');
      await vi.waitFor(() => expect(errorsIn(app.entries())).toHaveLength(2), { timeout: 10_000 });
      await inspector.close();
    });

    expect(exitCode).toBe(0);
    const publishedTrace = spans.filter(({ traceId }) => traceId === TRACE_ID);
    expect(publishedTrace).toContainEqual(
      expect.objectContaining({
        name: 'process q.event-store',
        kind: SpanKind.CONSUMER,
        parentSpanId: PARENT_SPAN_ID,
      }),
    );
    expect(publishedTrace.map(({ attributes }) => attributes['db.query.text'])).toContainEqual(
      expect.stringMatching(/^insert into "event_store" .* values \(\?, /),
    );
    // The health checks have no trace
    const [refused, ...others] = spans.filter(({ traceId }) => traceId !== TRACE_ID);
    expect(refused).toMatchObject({
      name: 'process q.event-store',
      status: { code: SpanStatusCode.ERROR },
      attributes: { 'error.type': 'InvalidEventError' },
    });
    expect(others).toEqual([]);
    expect(errorsIn(entries)).toContainEqual(
      expect.objectContaining({ context: 'AmqpConsumer', trace_id: refused.traceId }),
    );
    expect(metrics.keys()).toContain('nodejs.eventloop.utilization');
  });

  it('should pass an event on to a page, without a span for its stream, and not wait for the page on SIGTERM', async () => {
    let received: Promise<string> | undefined;

    const { exitCode, entries, spans } = await startApp({}, async (app) => {
      const open = (aggregateIds: string) =>
        fetch(`${app.url}/api/event-store/events?aggregateIds=${aggregateIds}`, {
          headers: { accept: 'text/event-stream' },
        });
      expect((await open('not-an-id')).status).toBe(400);
      received = (await open(event.aggregateId)).text();
      const inspector = await Inspector.open(app.vhost);
      await inspector.publish(EXCHANGE_NAME, `event.${event.eventType}`, EJSON.stringify(event));
      await inspector.close();
    });

    expect(exitCode).toBe(0);
    await expect(received).resolves.toContain(
      `data: {"eventType":"atm.balance-changed","aggregateId":"${event.aggregateId}"}`,
    );
    expect(spans.map(({ name }) => name)).not.toContainEqual(expect.stringMatching(/^GET/));
    expect(entries.filter(({ level }) => level === 'warn')).toEqual([]);
  });
});
