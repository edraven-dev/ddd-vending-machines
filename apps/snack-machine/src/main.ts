import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@vending-machines/config';
import { connectGrpcMicroservice, startHybridApp } from '@vending-machines/shared';
import { GracefulExpressAdapter } from '@vending-machines/shared/http';
import { join } from 'node:path';

import { AppModule } from './app/app.module';
import type { SnackMachineEnv } from './config/snack-machine.env';
import { createSwaggerConfig } from './config/swagger.config';

async function bootstrap() {
  const adapter = new GracefulExpressAdapter();
  const app = await NestFactory.create(AppModule, adapter);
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
  Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
