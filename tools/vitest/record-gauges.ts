import { metrics } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';

/** Starts the metrics of OpenTelemetry for a spec file and returns a function that measures its gauges. */
export const recordGauges = (): (() => Promise<Record<string, unknown>>) => {
  const reader = new PeriodicExportingMetricReader({
    exporter: new InMemoryMetricExporter(AggregationTemporality.DELTA),
  });
  const provider = new MeterProvider({ readers: [reader] });
  beforeAll(() => {
    metrics.setGlobalMeterProvider(provider);
  });
  afterAll(async () => {
    metrics.disable();
    await provider.shutdown();
  });

  return async () => {
    const { resourceMetrics, errors } = await reader.collect();
    // The SDK would log them with their stack on every export
    expect(errors).toEqual([]);
    const gauges = resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics);
    return Object.fromEntries(gauges.map(({ descriptor, dataPoints }) => [descriptor.name, dataPoints[0].value]));
  };
};
