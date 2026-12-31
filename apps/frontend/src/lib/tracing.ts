import { ROOT_CONTEXT, type Span, SpanKind, SpanStatusCode, trace, type Tracer } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import type { Fetch } from './api';

let tracer: Tracer | undefined;

const createTracer = (url: string): Tracer =>
  new TracerProvider({
    resource: defaultResource().merge(resourceFromAttributes({ 'service.name': 'frontend' })),
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url }) })],
  }).getTracer('frontend');

/** Records each request as a child of a span, and the app that gets the request continues the trace */
const fetchWithin =
  (parent: Span, tracer: Tracer, fetch: Fetch): Fetch =>
  async (path, init) => {
    const method = init.method ?? 'GET';
    const span = tracer.startSpan(
      method,
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'http.request.method': method,
          'url.full': location.origin + path,
          'server.address': location.hostname,
          'server.port': Number(location.port || (location.protocol === 'https:' ? 443 : 80)),
        },
      },
      trace.setSpan(ROOT_CONTEXT, parent),
    );
    const { traceId, spanId } = span.spanContext();
    const headers = new Headers(init.headers);
    headers.set('traceparent', `00-${traceId}-${spanId}-01`);
    try {
      const response = await fetch(path, { ...init, headers });
      span.setAttribute('http.response.status_code', response.status);
      if (!response.ok) {
        span.setAttribute('error.type', String(response.status)).setStatus({ code: SpanStatusCode.ERROR });
      }
      return response;
    } catch (error) {
      span.setAttribute('error.type', (error as Error).name).setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  };

/**
 * Runs what a click or the opening of a page does as one trace. Only requests through the `fetch` that `work` gets
 * belong to it, because after an `await` the browser no longer knows which click the code belongs to.
 */
export const traced = async <T>(name: string, fetch: Fetch, work: (fetch: Fetch) => Promise<T>): Promise<T> => {
  // A build without the address leaves out OpenTelemetry and everything below
  const url: string | undefined = import.meta.env.VITE_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  if (!url) {
    return work(fetch);
  }

  tracer ??= createTracer(url);
  const span = tracer.startSpan(name);
  try {
    return await work(fetchWithin(span, tracer, fetch));
  } catch (error) {
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw error;
  } finally {
    span.end();
  }
};
