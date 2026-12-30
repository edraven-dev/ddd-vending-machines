import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

/** Starts a server on a free port. It stops at the end of the test. */
export const listen = async (listener: RequestListener): Promise<{ server: Server; url: string }> => {
  const server = createServer(listener);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

/** Starts a collector that answers each request with the listener, and returns the traces that it receives. */
export const startCollector = async (answer: RequestListener): Promise<string[]> => {
  const received: string[] = [];
  const { url } = await listen((request, response) => {
    void text(request).then((body) => {
      received.push(body);
      answer(request, response);
    });
  });
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', url);
  vi.stubEnv('OTEL_EXPORTER_OTLP_PROTOCOL', 'http/json');
  vi.stubEnv('OTEL_METRICS_EXPORTER', 'none');
  return received;
};
