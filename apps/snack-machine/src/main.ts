import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@vending-machines/config';
import { logCrashes, PinoLogger } from '@vending-machines/logger';
import { GracefulExpressAdapter } from '@vending-machines/shared/http';
import { connectGrpcMicroservice, startHybridApp } from '@vending-machines/shared/nest';
import { join } from 'node:path';

import { AppModule } from './app.module';
import type { SnackMachineEnv } from './config/snack-machine.env';
import { createSwaggerConfig } from './infrastructure/http/swagger.config';

async function bootstrap() {
  const logger = new PinoLogger();
  logCrashes(logger);
  const adapter = new GracefulExpressAdapter(logger);
  const app = await NestFactory.create(AppModule, adapter, { logger });
  const config = app.get<ConfigService<SnackMachineEnv, true>>(ConfigService);
  const drainTimeoutMs = config.get('HTTP_DRAIN_TIMEOUT_MS', { infer: true });
  adapter.drainTimeoutMs = drainTimeoutMs;
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableShutdownHooks([], { useProcessExit: true });

  if (config.get('NODE_ENV', { infer: true }) === 'development') {
    createSwaggerConfig(app);
  }

  connectGrpcMicroservice(app, {
    package: 'snack_machine',
    protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
    url: config.get('GRPC_URL', { infer: true }),
    gracePeriod: drainTimeoutMs,
  });
  const port = config.get('PORT', { infer: true });
  await startHybridApp(app, port);
  logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
