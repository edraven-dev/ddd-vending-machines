import { status } from '@grpc/grpc-js';
import { MikroORM } from '@mikro-orm/postgresql';
import { Test, type TestingModule } from '@nestjs/testing';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { ConfigModule } from '@vending-machines/config';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import type { CreateAtmResponse } from '@vending-machines/proto';
import { Id } from '@vending-machines/shared';
import { Inspector, type TestVhost } from '../../../../../libs/events/src/test/integration/support/broker';
import { grpcClient } from '../../../../../tools/vitest/grpc-client';
import { type SentSpan, startApp } from '../../../../../tools/vitest/start-app';
import { atmEnv } from '../../config/atm.env';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const PARENT_SPAN_ID = 'b7ad6b7169203331';

describe('The built app once it runs', () => {
  let module: TestingModule;
  let orm: MikroORM;

  const atmClient = (url: string) => grpcClient(url, 'atm/atm.proto', 'atm.AtmProtoService');

  const createAtm = async (atm: ReturnType<typeof atmClient>, metadata?: Record<string, string>): Promise<string> => {
    const answer = await atm.call('CreateAtm', { operationId: Id.generate().value }, { metadata });
    return (answer as CreateAtmResponse).id;
  };

  const ofKind = (spans: SentSpan[], kind: SpanKind) => spans.filter((span) => span.kind === kind);

  const statementsOf = (spans: SentSpan[]) => spans.map(({ attributes }) => attributes['db.query.text']);

  const headersOfPublishedEvent = async (vhost: TestVhost) => {
    const inspector = await Inspector.open(vhost);
    try {
      return await vi.waitFor(
        async () => {
          const message = await inspector.get('q.unrouted');
          assert(message, 'the event should have been published');
          return message.properties.headers;
        },
        { timeout: 10_000 },
      );
    } finally {
      await inspector.close();
    }
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv), LoggerModule, DatabaseModule],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    await orm.schema.clear();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should trace a gRPC call and an HTTP request down to the database and the event and end with code 0 on SIGTERM', async () => {
    let id = '';
    let traceId: string | null = null;
    let eventHeaders: unknown;
    // The relay leaves it alone, so it is still there when the app stops
    await orm.em.fork().insert(OutboxEntity, {
      eventId: Id.generate().value,
      eventType: 'atm.created',
      occurredAt: new Date(),
      content: '{}',
      retryAt: new Date(Date.now() + 3_600_000),
    });

    const { exitCode, entries, spans, metrics } = await startApp({}, async ({ url, grpcUrl, vhost }) => {
      const atm = atmClient(grpcUrl);
      id = await createAtm(atm, { traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01` });
      atm.close();
      eventHeaders = await headersOfPublishedEvent(vhost);
      const response = await fetch(`${url}/api/atm/${id}`);
      await response.json();
      traceId = response.headers.get('X-Trace-Id');
    });

    expect(exitCode).toBe(0);
    const grpcCall = spans.filter((span) => span.traceId === TRACE_ID);
    const [grpcSpan] = ofKind(grpcCall, SpanKind.SERVER);
    expect(grpcSpan).toMatchObject({
      name: 'grpc.atm.AtmProtoService/CreateAtm',
      parentSpanId: PARENT_SPAN_ID,
      attributes: { 'rpc.grpc.status_code': 0 },
    });
    expect(statementsOf(grpcCall)).toContainEqual(expect.stringMatching(/^insert into "atm" .* values \(\?, /));
    const [eventSpan] = ofKind(grpcCall, SpanKind.PRODUCER);
    expect(eventSpan).toMatchObject({ name: 'publish event.atm.created', parentSpanId: grpcSpan.spanId });
    expect(eventHeaders).toMatchObject({ traceparent: `00-${TRACE_ID}-${eventSpan.spanId}-01` });
    const httpRequest = spans.filter((span) => span.traceId === traceId);
    expect(ofKind(httpRequest, SpanKind.SERVER)).toMatchObject([
      { name: 'GET /api/atm/:id', attributes: { 'http.response.status_code': 200 } },
    ]);
    expect(statementsOf(ofKind(httpRequest, SpanKind.CLIENT))).toEqual([
      expect.stringMatching(/^select .* from "atm" .*"id" = \?/),
    ]);
    expect(httpRequest).toHaveLength(2);
    expect(entries).toContainEqual(
      expect.objectContaining({ context: 'LoggerMiddleware', msg: `GET /api/atm/${id} 200`, trace_id: traceId }),
    );
    // Neither the health checks nor the polling of the outbox relay
    expect(spans.filter((span) => span.traceId !== TRACE_ID && span.traceId !== traceId)).toEqual([]);
    expect(metrics.keys()).toContain('http.server.request.duration');
    expect(metrics.get('outbox.events.pending')).toBe(1);
    expect(metrics.get('outbox.events.refused')).toBe(1);
  });

  it('should mark a gRPC call as failed when its deadline has passed or it ends in an unexpected error', async () => {
    const errorsIn = (entries: Record<string, unknown>[]) =>
      entries.filter(({ context }) => context === 'RpcExceptionsHandler');

    const { entries, spans } = await startApp({ DB_LOCK_TIMEOUT_MS: '1000' }, async ({ grpcUrl, ...app }) => {
      const atm = atmClient(grpcUrl);
      const id = await createAtm(atm);
      await orm.em.fork().transactional(async (em) => {
        await em.execute(`select 1 from "atm" where "id" = '${id}' for update`);
        const calls = [atm.call('DeleteAtm', { id }, { deadlineMs: 500 }), atm.call('DeleteAtm', { id })];
        await expect(calls[0]).rejects.toMatchObject({ code: status.DEADLINE_EXCEEDED });
        await expect(calls[1]).rejects.toMatchObject({ code: status.UNKNOWN });
        // Without the lock, the call that got no answer would still succeed
        await vi.waitFor(() => expect(errorsIn(app.entries())).toHaveLength(2), { timeout: 3_000 });
      });
      atm.close();
    });

    const deletions = spans.filter(({ name }) => name === 'grpc.atm.AtmProtoService/DeleteAtm');
    expect(deletions.map((span) => span.status)).toEqual([
      { code: SpanStatusCode.ERROR, message: 'cancelled' },
      { code: SpanStatusCode.ERROR, message: 'Internal server error' },
    ]);
    expect(new Set(errorsIn(entries).map((entry) => entry.trace_id))).toEqual(
      new Set(deletions.map((span) => span.traceId)),
    );
  });
});
