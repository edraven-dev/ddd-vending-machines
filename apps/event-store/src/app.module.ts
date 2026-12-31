import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@vending-machines/config';
import { AmqpHealthIndicator, AmqpModule } from '@vending-machines/events/amqp';
import { HealthModule } from '@vending-machines/health';
import { LoggerModule } from '@vending-machines/logger';
import { TelemetryShutdown } from '@vending-machines/telemetry';
import { type EventStoreEnv, eventStoreEnv } from './config/event-store.env';
import { EventStoreModule } from './event-store.module';
import { DatabaseModule } from './infrastructure/persistence/database.module';

@Module({
  imports: [
    ConfigModule.forRoot(eventStoreEnv),
    LoggerModule,
    AmqpModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EventStoreEnv, true>) => ({
        appName: 'event-store',
        url: config.get('RABBITMQ_URL', { infer: true }),
        maxQueueLength: config.get('AMQP_MAX_QUEUE_LENGTH', { infer: true }),
      }),
    }),
    DatabaseModule,
    EventStoreModule,
    HealthModule.forRoot([AmqpHealthIndicator]),
  ],
  providers: [{ provide: APP_PIPE, useClass: StandardSchemaValidationPipe }, TelemetryShutdown],
})
export class AppModule {}
