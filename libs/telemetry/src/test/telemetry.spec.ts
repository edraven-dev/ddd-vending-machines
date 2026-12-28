import { Logger } from '@nestjs/common';
import { context, diag, isSpanContextValid, logs, metrics, propagation, trace } from '@opentelemetry/api';
import type { MockInstance } from 'vitest';
import { startTelemetry, stopTelemetry } from '../lib/telemetry';
import { startCollector } from './support/collector';

// The collector runs in the same process, so its requests would become spans too
vi.mock('../lib/instrumentations', () => ({ createInstrumentations: () => [] }));

describe('telemetry', () => {
  let warn: MockInstance<typeof Logger.warn>;

  const endASpan = () => trace.getTracer('spec').startSpan('work').end();

  beforeEach(() => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', undefined);
    warn = vi.spyOn(Logger, 'warn').mockReturnValue();
  });

  afterEach(() => {
    [context, diag, logs, metrics, propagation, trace].forEach((api) => api.disable());
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('should give a span a valid id and send nothing without the address of a collector', async () => {
    startTelemetry('spec', Logger);

    const span = trace.getTracer('spec').startSpan('work');
    span.end();
    await stopTelemetry(Logger);

    expect(isSpanContextValid(span.spanContext())).toBe(true);
    // The SDK's default address would fail or take too long
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    { variable: undefined, name: 'spec' },
    { variable: 'renamed', name: 'renamed' },
  ])('should send spans as $name when OTEL_SERVICE_NAME is $variable', async ({ variable, name }) => {
    vi.stubEnv('OTEL_SERVICE_NAME', variable);
    const received = await startCollector((_request, response) => response.end());
    startTelemetry('spec', Logger);

    endASpan();
    await stopTelemetry(Logger);

    expect(received.join()).toContain(`{"key":"service.name","value":{"stringValue":"${name}"}}`);
    // Elastic takes the language of the service from it
    expect(received.join()).toContain('{"key":"telemetry.sdk.language","value":{"stringValue":"nodejs"}}');
    expect(warn).not.toHaveBeenCalled();
  });

  it('should ignore the baggage of a client', () => {
    startTelemetry('spec', Logger);

    expect(propagation.fields()).toEqual(['traceparent', 'tracestate']);
  });

  it('should only warn about a variable that the SDK does not understand', async () => {
    await startCollector((_request, response) => response.end());
    vi.stubEnv('OTEL_METRICS_EXPORTER', 'wrong');

    startTelemetry('spec', Logger);
    await stopTelemetry(Logger);

    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('wrong'), 'startTelemetry');
  });

  // Without metrics, it is not the constructor of the SDK that throws, but its start
  it.each([undefined, 'none'])(
    'should log an error and go on when the SDK cannot start and OTEL_METRICS_EXPORTER is %s',
    async (exporter) => {
      vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://collector:431700');
      vi.stubEnv('OTEL_EXPORTER_OTLP_PROTOCOL', 'grpc');
      vi.stubEnv('OTEL_METRICS_EXPORTER', exporter);
      const error = vi.spyOn(Logger, 'error').mockReturnValue();

      startTelemetry('spec', Logger);
      await stopTelemetry(Logger);

      expect(error).toHaveBeenCalledExactlyOnceWith(
        'Starting the telemetry failed',
        expect.objectContaining({ message: 'Invalid URL' }),
        'startTelemetry',
      );
    },
  );

  it('should warn about failed exports only once in 5 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('OTEL_BSP_SCHEDULE_DELAY', '1');
    const received = await startCollector((_request, response) => response.writeHead(400).end());
    startTelemetry('spec', Logger);
    const failAnExport = async () => {
      const count = received.length;
      endASpan();
      await vi.waitFor(() => expect(received).toHaveLength(count + 1));
    };

    await failAnExport();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await failAnExport();
    await failAnExport();

    expect(warn).toHaveBeenCalledExactlyOnceWith('Sending telemetry failed', expect.any(Error), 'startTelemetry');

    vi.setSystemTime(Date.now() + 5 * 60_000);
    await failAnExport();

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
  });

  it('should only warn when the last export fails', async () => {
    await startCollector((_request, response) => response.writeHead(400).end());
    startTelemetry('spec', Logger);

    endASpan();
    await stopTelemetry(Logger);

    expect(warn).toHaveBeenCalledExactlyOnceWith('Sending the last telemetry failed', expect.any(Error));
  });

  it('should wait 3 s at most for a collector that does not answer', async () => {
    await startCollector(() => undefined);
    startTelemetry('spec', Logger);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    endASpan();
    const stopping = stopTelemetry(Logger);
    await vi.advanceTimersByTimeAsync(3_000);
    await stopping;

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'The telemetry did not close within 3000 ms; shutting down without it',
    );
  });

  it('should log what the SDK says about itself from the level in OTEL_LOG_LEVEL up, without a trace id', () => {
    vi.stubEnv('OTEL_LOG_LEVEL', 'debug');
    const print = vi.spyOn(console, 'debug').mockReturnValue();
    const activeSpans: unknown[] = [];
    const debug = vi.spyOn(Logger, 'debug').mockImplementation(() => activeSpans.push(trace.getActiveSpan()));
    startTelemetry('spec', Logger);
    print.mockClear();
    debug.mockClear();
    activeSpans.splice(0);

    trace.getTracer('spec').startActiveSpan('work', () => diag.debug('Exporting', { spans: 1 }));

    expect(debug).toHaveBeenCalledExactlyOnceWith('Exporting { spans: 1 }', 'startTelemetry');
    expect(activeSpans).toEqual([undefined]);
    expect(print).not.toHaveBeenCalled();
  });

  it('should log only warnings and errors of the SDK without OTEL_LOG_LEVEL', () => {
    const log = vi.spyOn(Logger, 'log').mockReturnValue();
    const error = vi.spyOn(Logger, 'error').mockReturnValue();
    startTelemetry('spec', Logger);

    diag.info('Fine');
    diag.warn('Odd');
    diag.error('Wrong');

    expect(log).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith('Odd', 'startTelemetry');
    expect(error).toHaveBeenCalledExactlyOnceWith('Wrong', 'startTelemetry');
  });
});
