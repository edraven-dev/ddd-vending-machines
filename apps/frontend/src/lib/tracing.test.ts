import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { lost, recordSpans } from '../test/support';
import type { Fetch } from './api';
import { traced } from './tracing';

describe('traced', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('should make all requests of a click children of one span, and tell the server', async () => {
    const spans = recordSpans();
    const fetchMock = vi.fn<Fetch>(async () => Response.json({}));

    const answer = await traced('load cash', fetchMock, async (fetch) => {
      await fetch('/api/management/1/load-cash-to-atm/2', { method: 'POST' });
      await Promise.all([fetch('/api/management/1', {}), fetch('/api/atm/2', {})]);
      return '$264.60 loaded';
    });

    expect(answer).toBe('$264.60 loaded');
    expect(spans.map(({ name, kind }) => [name, kind])).toStrictEqual([
      ['POST', SpanKind.CLIENT],
      ['GET', SpanKind.CLIENT],
      ['GET', SpanKind.CLIENT],
      ['load cash', SpanKind.INTERNAL],
    ]);
    const { traceId, spanId } = spans[3].spanContext();
    expect(spans.map(({ parentSpanContext }) => parentSpanContext?.spanId)).toStrictEqual([
      spanId,
      spanId,
      spanId,
      undefined,
    ]);
    expect(fetchMock.mock.calls.map(([, { headers }]) => new Headers(headers).get('traceparent'))).toStrictEqual(
      spans.slice(0, 3).map((span) => `00-${traceId}-${span.spanContext().spanId}-01`),
    );
  });

  it('should give each click a trace of its own', async () => {
    const spans = recordSpans();

    await traced('insert money', fetch, async () => undefined);
    await traced('buy snack', fetch, async () => undefined);

    expect(new Set(spans.map((span) => span.spanContext().traceId)).size).toBe(2);
  });

  it.each([
    ['http://localhost:5173', 'localhost', 5173],
    ['https://vending-machines.test', 'vending-machines.test', 443],
  ])('should describe a request to %s and send it unchanged except for the trace', async (origin, host, port) => {
    vi.stubGlobal('location', new URL(origin));
    const spans = recordSpans();
    const fetchMock = vi.fn<Fetch>(async () => Response.json({}, { status: 201 }));
    const init: RequestInit = { method: 'POST', body: '{"amount":"7.00"}', signal: new AbortController().signal };

    await traced('take money', fetchMock, (fetch) =>
      fetch('/api/atm/1/take-money', { ...init, headers: { 'Content-Type': 'application/json' } }),
    );

    expect(spans[0].attributes).toStrictEqual({
      'http.request.method': 'POST',
      'url.full': `${origin}/api/atm/1/take-money`,
      'server.address': host,
      'server.port': port,
      'http.response.status_code': 201,
    });
    const headers = expect.any(Headers);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/atm/1/take-money', { ...init, headers });
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Content-Type')).toBe('application/json');
  });

  it.each([404, 503])(
    'should fail a request that is answered with %i, but not a click that goes on',
    async (status) => {
      const spans = recordSpans();
      const fetchMock = vi.fn<Fetch>(async () => Response.json({}, { status }));

      await traced('unload cash', fetchMock, (fetch) => fetch('/api/management/1', {}));

      expect(spans).toMatchObject([
        { attributes: { 'error.type': String(status) }, status: { code: SpanStatusCode.ERROR } },
        { name: 'unload cash', status: { code: SpanStatusCode.UNSET } },
      ]);
    },
  );

  it('should fail the request and the click after a lost answer, without the text of the error', async () => {
    const spans = recordSpans();
    const fetchMock = vi.fn<Fetch>().mockRejectedValue(lost);

    await expect(traced('take money', fetchMock, (fetch) => fetch('/api/atm/1/take-money', {}))).rejects.toBe(lost);

    expect(spans.map(({ status }) => status)).toStrictEqual([
      { code: SpanStatusCode.ERROR },
      { code: SpanStatusCode.ERROR },
    ]);
    expect(spans[0].attributes['error.type']).toBe('TypeError');
    expect(JSON.stringify(spans.map(({ attributes, events }) => [attributes, events]))).not.toContain(lost.message);
  });

  it('should leave the requests alone without a collector', async () => {
    const work = vi.fn<(fetch: Fetch) => Promise<string>>().mockResolvedValue('Cash unloaded');

    await expect(traced('unload cash', fetch, work)).resolves.toBe('Cash unloaded');

    expect(work).toHaveBeenCalledExactlyOnceWith(fetch);
  });
});
