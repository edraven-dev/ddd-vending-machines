import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@vending-machines/config';
import { logCrashes, PinoLogger } from '@vending-machines/logger';
import { GracefulExpressAdapter } from '@vending-machines/shared/http';

import { AppModule } from './app.module';
import type { ManagementEnv } from './config/management.env';
import { createSwaggerConfig } from './infrastructure/http/swagger.config';

async function bootstrap() {
  const logger = new PinoLogger();
  logCrashes(logger);
  const adapter = new GracefulExpressAdapter(logger);
  const app = await NestFactory.create(AppModule, adapter, { logger });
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
  logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
