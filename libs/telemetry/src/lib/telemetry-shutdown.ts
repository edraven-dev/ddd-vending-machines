import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { stopTelemetry } from './telemetry';

/** Belongs in the providers of the AppModule: there it runs after the last request and before Postgres closes. */
@Injectable()
export class TelemetryShutdown implements OnApplicationShutdown {
  constructor(private readonly logger: Logger) {}

  async onApplicationShutdown(): Promise<void> {
    // The span of a request that was cut off ends only now
    await new Promise((resolve) => setTimeout(resolve, 0));
    await stopTelemetry(this.logger);
  }
}
