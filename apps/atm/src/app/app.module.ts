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
import { AtmModule } from './atm/atm.module';
import { DatabaseModule } from './database/database.module';

@Module({
  imports: [
    DatabaseModule,
    EventsModule.forRoot({
      appName: 'atm',
      url: process.env.RABBITMQ_URL || 'amqp://rabbitmq:rabbitmq@localhost:5672',
    }),
    OutboxRelayModule.forRoot(),
    AtmModule,
    HealthModule.forRoot([AmqpHealthIndicator]),
  ],
  providers: [ValidationProvider, InvalidOperationExceptionFilterProvider],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
