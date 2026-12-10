import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { positiveIntegerFromEnv } from '@vending-machines/shared/env';
import { GracefulExpressAdapter } from '@vending-machines/shared/http';

import { AppModule } from './app/app.module';
import { createSwaggerConfig } from './config/swagger.config';

async function bootstrap() {
  const app = await NestFactory.create(
    AppModule,
    new GracefulExpressAdapter(positiveIntegerFromEnv('HTTP_DRAIN_TIMEOUT_MS', 10_000)),
  );
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableShutdownHooks([], { useProcessExit: true });

  if (process.env.NODE_ENV === 'development') {
    createSwaggerConfig(app);
  }

  const port = process.env.PORT || 3000;
  await app.listen(port);
  Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
