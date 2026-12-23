import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@vending-machines/config';
import { GracefulExpressAdapter } from '@vending-machines/shared/http';

import { AppModule } from './app/app.module';
import type { ManagementEnv } from './config/management.env';
import { createSwaggerConfig } from './config/swagger.config';

async function bootstrap() {
  const adapter = new GracefulExpressAdapter();
  const app = await NestFactory.create(AppModule, adapter);
  const config = app.get<ConfigService<ManagementEnv, true>>(ConfigService);
  adapter.drainTimeoutMs = config.get('HTTP_DRAIN_TIMEOUT_MS', { infer: true });
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableShutdownHooks([], { useProcessExit: true });

  if (config.get('NODE_ENV', { infer: true }) === 'development') {
    createSwaggerConfig(app);
  }

  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
