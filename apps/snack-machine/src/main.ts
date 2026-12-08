import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { connectGrpcMicroservice } from '@vending-machines/shared';
import { join } from 'node:path';

import { AppModule } from './app/app.module';
import { createSwaggerConfig } from './config/swagger.config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableShutdownHooks();

  if (process.env.NODE_ENV === 'development') {
    createSwaggerConfig(app);
  }

  connectGrpcMicroservice(app, {
    package: 'snack_machine',
    protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
    url: process.env.GRPC_URL || 'localhost:40052',
  });
  await app.startAllMicroservices();
  const port = process.env.PORT || 3000;
  await app.listen(port);
  Logger.log(`🚀 Application is running on: http://localhost:${port}/${globalPrefix}`);
}

await bootstrap();
