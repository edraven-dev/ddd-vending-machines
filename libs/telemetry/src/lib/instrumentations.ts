import { ExpressInstrumentation, ExpressLayerType } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { ServerResponse } from 'node:http';

// A text with a backslash in it starts with an E. A quote in a text is doubled, so the text looks like several in a row
const VALUES = /E?(?:'[^']*')+|\b\d+(?:\.\d+)?\b/g;

export const withoutValues = (sql: string): string => sql.replace(VALUES, '?');

/** The instrumentations that every app needs. */
export const createInstrumentations = () => [
  new HttpInstrumentation({
    // The span of an event stream would last as long as its page is open
    ignoreIncomingRequestHook: ({ url, headers }) =>
      url?.startsWith('/api/health/') || headers.accept === 'text/event-stream',
    responseHook: (span, response) => {
      // It could also be the answer to a request of the app itself
      if (response instanceof ServerResponse) {
        response.setHeader('X-Trace-Id', span.spanContext().traceId);
      }
    },
  }),
  // No spans of its own, only the route in the name of the HTTP span
  new ExpressInstrumentation({ ignoreLayersType: Object.values(ExpressLayerType) }),
  new PgInstrumentation({
    // Otherwise every poll of the outbox relay would be a trace
    requireParentSpan: true,
    ignoreConnectSpans: true,
    // MikroORM writes the values into the statement
    requestHook: (span, { query }) => {
      span.setAttribute('db.query.text', withoutValues(query.text));
    },
  }),
  new RuntimeNodeInstrumentation(),
];
