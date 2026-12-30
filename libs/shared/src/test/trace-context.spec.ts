import { context, trace } from '@opentelemetry/api';
import { recordSpans } from '../../../../tools/vitest/record-spans';
import { continueTrace, currentTrace } from '../lib/database/trace-context';

describe('A trace that a row keeps', () => {
  recordSpans();
  const tracer = trace.getTracer('spec');

  it('should be continued by later work, as if that ran in the same app', () => {
    const [request, stored] = tracer.startActiveSpan('request', (span) => [span.spanContext(), currentTrace()]);

    const continued = tracer.startActiveSpan('job', () =>
      continueTrace(JSON.parse(JSON.stringify(stored)), () => trace.getSpanContext(context.active())),
    );

    expect(continued).toEqual({ ...request, isRemote: false });
  });

  it.each([
    { row: 'from outside of a trace', read: currentTrace },
    { row: 'from before the column existed', read: () => null },
  ])('should leave the work for a row $row where it is', ({ read }) => {
    const stored = read();

    const [job, continued] = tracer.startActiveSpan('job', (span) => [
      span,
      continueTrace(stored, () => trace.getActiveSpan()),
    ]);

    expect(continued).toBe(job);
  });
});
