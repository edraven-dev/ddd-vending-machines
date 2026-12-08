import { BullModule } from '@nestjs/bullmq';
import { Global, MiddlewareConsumer, Module, NestModule, Provider } from '@nestjs/common';
import { EventsModule } from '@vending-machines/events';
import { AmqpHealthIndicator } from '@vending-machines/events/amqp';
import {
  APP_NAME_TOKEN,
  InvalidOperationExceptionFilterProvider,
  LoggerMiddleware,
  ValidationProvider,
} from '@vending-machines/shared';
import { HealthModule } from '@vending-machines/shared/health';
import { BullConfig } from './config/bull.config';
import { DatabaseModule } from './database/database.module';
import { RedisHealthIndicator } from './health/redis.health';
import { ManagementModule } from './management/management.module';

const AppNameProvider: Provider = { provide: APP_NAME_TOKEN, useValue: 'management' };

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({ useClass: BullConfig }),
    DatabaseModule,
    EventsModule,
    ManagementModule,
    HealthModule.forRoot([AmqpHealthIndicator, RedisHealthIndicator]),
  ],
  providers: [AppNameProvider, ValidationProvider, InvalidOperationExceptionFilterProvider],
  exports: [AppNameProvider],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
