import { Logger } from '@nestjs/common';
import { get, type RequestListener } from 'node:http';
import { startTelemetry } from '../lib/telemetry';
import { TelemetryShutdown } from '../lib/telemetry-shutdown';
import { listen, startCollector } from './support/collector';

// Alone in its file: only the first start in a process can patch http
describe('TelemetryShutdown', () => {
  it('should send the span of a request that was cut off just before', async () => {
    const received = await startCollector((_request, response) => response.end());
    startTelemetry('spec', new Logger());
    const handle = vi.fn<RequestListener>();
    const { server, url } = await listen(handle);
    get(`${url}/slow`).on('error', () => undefined);
    await vi.waitFor(() => expect(handle).toHaveBeenCalled());

    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    await new TelemetryShutdown(new Logger()).onApplicationShutdown();

    expect(received.join()).toContain('{"key":"url.path","value":{"stringValue":"/slow"}}');
  });
});
