import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@vending-machines/config';
import { AmqpHealthIndicator, AmqpModule } from '@vending-machines/events/amqp';
import { HealthModule } from '@vending-machines/health';
import { LoggerModule } from '@vending-machines/logger';
import { TelemetryShutdown } from '@vending-machines/telemetry';
import { type EventStreamsEnv, eventStreamsEnv } from './config/event-streams.env';
import { EventStreamsController } from './infrastructure/http/event-streams.controller';
import { DomainEvents } from './infrastructure/messaging/domain-events';

@Module({
  imports: [
    ConfigModule.forRoot(eventStreamsEnv),
    LoggerModule,
    AmqpModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EventStreamsEnv, true>) => ({
        appName: 'event-streams',
        url: config.get('RABBITMQ_URL', { infer: true }),
      }),
    }),
    HealthModule.forRoot([AmqpHealthIndicator]),
  ],
  controllers: [EventStreamsController],
  providers: [DomainEvents, { provide: APP_PIPE, useClass: StandardSchemaValidationPipe }, TelemetryShutdown],
})
export class AppModule {}
