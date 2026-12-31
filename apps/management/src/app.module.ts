import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@vending-machines/config';
import { EventsModule } from '@vending-machines/events/amqp';
import { OutboxRelayModule } from '@vending-machines/events/outbox';
import { DatabaseHealthIndicator, HealthModule } from '@vending-machines/health';
import { LoggerModule } from '@vending-machines/logger';
import {
  DomainExceptionFilterProvider,
  GrpcLogger,
  LoggerMiddleware,
  ValidationProvider,
} from '@vending-machines/shared/nest';
import { TelemetryShutdown } from '@vending-machines/telemetry';
import { type ManagementEnv, managementEnv } from './config/management.env';
import { BullConfig } from './infrastructure/jobs/bull.config';
import { RedisHealthIndicator } from './infrastructure/jobs/redis.health';
import { DatabaseModule } from './infrastructure/persistence/database.module';
import { ManagementModule } from './management.module';

@Module({
  imports: [
    ConfigModule.forRoot(managementEnv),
    LoggerModule,
    BullModule.forRootAsync({ useClass: BullConfig }),
    DatabaseModule,
    EventsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<ManagementEnv, true>) => ({
        appName: 'management',
        url: config.get('RABBITMQ_URL', { infer: true }),
        maxQueueLength: config.get('AMQP_MAX_QUEUE_LENGTH', { infer: true }),
      }),
    }),
    OutboxRelayModule.forRoot(),
    ManagementModule,
    HealthModule.forRoot([DatabaseHealthIndicator, RedisHealthIndicator]),
  ],
  providers: [ValidationProvider, DomainExceptionFilterProvider, GrpcLogger, TelemetryShutdown],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
