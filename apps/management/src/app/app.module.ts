import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { EventsModule } from '@vending-machines/events';
import { AmqpHealthIndicator } from '@vending-machines/events/amqp';
import { OutboxRelayModule } from '@vending-machines/events/outbox';
import {
  InvalidOperationExceptionFilterProvider,
  LoggerMiddleware,
  ValidationProvider,
} from '@vending-machines/shared';
import { HealthModule } from '@vending-machines/shared/health';
import { BullConfig } from './config/bull.config';
import { DatabaseModule } from './database/database.module';
import { RedisHealthIndicator } from './health/redis.health';
import { ManagementModule } from './management/management.module';

@Module({
  imports: [
    BullModule.forRootAsync({ useClass: BullConfig }),
    DatabaseModule,
    EventsModule.forRoot({
      appName: 'management',
      url: process.env.RABBITMQ_URL || 'amqp://rabbitmq:rabbitmq@localhost:5672',
    }),
    OutboxRelayModule.forRoot(),
    ManagementModule,
    HealthModule.forRoot([AmqpHealthIndicator, RedisHealthIndicator]),
  ],
  providers: [ValidationProvider, InvalidOperationExceptionFilterProvider],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
