import { context, propagation, ROOT_CONTEXT, trace } from '@opentelemetry/api';

/** A trace as a row keeps it, for the work that is done later because of the row. */
export type TraceContext = Record<string, string>;

export const currentTrace = (): TraceContext => {
  const traceContext: TraceContext = {};
  propagation.inject(context.active(), traceContext);
  return traceContext;
};

/** Runs the work in the trace of a row. */
export const continueTrace = <T>(traceContext: TraceContext | null | undefined, work: () => T): T => {
  const parent = trace.getSpanContext(propagation.extract(ROOT_CONTEXT, traceContext ?? {}));
  // Elastic turns every span below a remote parent into a transaction
  return parent ? context.with(trace.setSpanContext(ROOT_CONTEXT, { ...parent, isRemote: false }), work) : work();
};
