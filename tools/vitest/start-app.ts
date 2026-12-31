import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { json } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { TestVhost } from '../../libs/events/src/test/integration/support/broker';
import { buildApp } from './run-app';

const START_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 20_000;

interface OtlpAttribute {
  key: string;
  value: Record<string, unknown>;
}

interface OtlpSpan {
  name: string;
  kind: number;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  status: { code?: number; message?: string };
  attributes: OtlpAttribute[];
}

interface OtlpMetric {
  name: string;
  gauge?: { dataPoints: { asInt?: number; asDouble?: number }[] };
}

interface OtlpRequest {
  resourceSpans?: { scopeSpans: { spans: OtlpSpan[] }[] }[];
  resourceMetrics?: { scopeMetrics: { metrics: OtlpMetric[] }[] }[];
}

export type SentSpan = Omit<OtlpSpan, 'attributes'> & { attributes: Record<string, unknown> };

export interface StartedApp {
  url: string;
  grpcUrl: string;
  vhost: TestVhost;
  /** What it has logged so far */
  entries: () => Record<string, unknown>[];
}

const listen = async (server: Server): Promise<number> => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return (server.address() as AddressInfo).port;
};

const freePort = async (): Promise<number> => {
  const server = createServer();
  const port = await listen(server);
  await once(server.close(), 'close');
  return port;
};

const startCollector = async () => {
  const spans: SentSpan[] = [];
  /** The last value of each metric, or undefined if it isn't a gauge */
  const metrics = new Map<string, number | undefined>();
  const server = createServer((request, response) => {
    void json(request).then((body) => {
      const { resourceSpans = [], resourceMetrics = [] } = body as OtlpRequest;
      for (const span of resourceSpans.flatMap(({ scopeSpans }) => scopeSpans.flatMap((scope) => scope.spans))) {
        const attributes = span.attributes.map(({ key, value }) => [key, Object.values(value)[0]]);
        // OTLP counts the kinds from 1, the SpanKind of @opentelemetry/api from 0
        spans.push({ ...span, kind: span.kind - 1, attributes: Object.fromEntries(attributes) });
      }
      for (const metric of resourceMetrics.flatMap(({ scopeMetrics }) =>
        scopeMetrics.flatMap((scope) => scope.metrics),
      )) {
        const point = metric.gauge?.dataPoints.at(-1);
        metrics.set(metric.name, point?.asInt ?? point?.asDouble);
      }
      response.end();
    });
  });
  return { url: `http://127.0.0.1:${await listen(server)}`, spans, metrics, close: () => server.close() };
};

/**
 * Builds the app of the current package, starts it, stops it with SIGTERM once `use` is done, and returns what it checked
 * for its readiness, its exit code, its log entries and what it sent to its collector.
 */
export const startApp = async (env: Record<string, string>, use: (app: StartedApp) => Promise<void>) => {
  buildApp();
  // Of its own, so the app can't take events from the queues of a developer
  const vhost = new TestVhost(`start-${basename(process.cwd())}`);
  await vhost.create();
  const collector = await startCollector();
  const url = `http://127.0.0.1:${await freePort()}`;
  const grpcUrl = `127.0.0.1:${await freePort()}`;
  const app = spawn(process.execPath, ['dist/main.mjs'], {
    env: {
      ...process.env,
      PORT: new URL(url).port,
      GRPC_URL: grpcUrl,
      RABBITMQ_URL: vhost.url(),
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      // So spans arrive only because the app sends the last ones before it exits, like the metrics
      OTEL_BSP_SCHEDULE_DELAY: '60000',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines: string[] = [];
  const entries = () => lines.map((line): Record<string, unknown> => JSON.parse(line));
  createInterface(app.stdout).on('line', (line) => lines.push(line));
  const closed = once(app, 'close');

  const waitUntilReady = async (): Promise<string[]> => {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (app.exitCode === null && Date.now() < deadline) {
      const response = await fetch(`${url}/api/health/ready`).catch(() => undefined);
      if (response?.ok) {
        const { details } = (await response.json()) as { details: Record<string, unknown> };
        return Object.keys(details);
      }
      await sleep(100);
    }
    throw new Error('The app did not start');
  };

  try {
    const checks = await waitUntilReady();
    await use({ url, grpcUrl, vhost, entries });
    app.kill('SIGTERM');
    const [exitCode] = await Promise.race([
      closed,
      sleep(STOP_TIMEOUT_MS, undefined, { ref: false }).then(() => {
        throw new Error('The app did not stop');
      }),
    ]);
    return {
      checks,
      exitCode,
      entries: entries(),
      spans: collector.spans,
      metrics: collector.metrics,
    };
  } catch (error) {
    throw new Error(`It logged:\n${lines.join('\n')}`, { cause: error });
  } finally {
    app.kill('SIGKILL');
    await closed;
    collector.close();
    await vhost.delete();
  }
};
