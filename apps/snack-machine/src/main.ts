import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { connectGrpcMicroservice, startHybridApp } from '@vending-machines/shared';
import { positiveIntegerFromEnv } from '@vending-machines/shared/env';
import { GracefulExpressAdapter } from '@vending-machines/shared/http';
import { join } from 'node:path';

import { AppModule } from './app/app.module';
import { createSwaggerConfig } from './config/swagger.config';

async function bootstrap() {
  const drainTimeoutMs = positiveIntegerFromEnv('HTTP_DRAIN_TIMEOUT_MS', 10_000);
  const app = await NestFactory.create(AppModule, new GracefulExpressAdapter(drainTimeoutMs));
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableShutdownHooks([], { useProcessExit: true });

  if (process.env.NODE_ENV === 'development') {
    createSwaggerConfig(app);
  }

  connectGrpcMicroservice(app, {
    package: 'snack_machine',
    protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
    url: process.env.GRPC_URL || 'localhost:40052',
    gracePeriod: drainTimeoutMs,
  });
  const port = process.env.PORT || 3000;
  await startHybridApp(app, port);
  Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
