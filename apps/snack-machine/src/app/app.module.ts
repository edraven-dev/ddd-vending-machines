import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { EventsModule } from '@vending-machines/events';
import { AmqpHealthIndicator } from '@vending-machines/events/amqp';
import {
  InvalidOperationExceptionFilterProvider,
  LoggerMiddleware,
  ValidationProvider,
} from '@vending-machines/shared';
import { HealthModule } from '@vending-machines/shared/health';
import { DatabaseModule } from './database/database.module';
import { SnackMachineModule } from './snack-machine/snack-machine.module';

@Module({
  imports: [
    DatabaseModule,
    EventsModule.forRoot({
      appName: 'snack-machine',
      url: process.env.RABBITMQ_URL || 'amqp://rabbitmq:rabbitmq@localhost:5672',
    }),
    SnackMachineModule,
    HealthModule.forRoot([AmqpHealthIndicator]),
  ],
  providers: [ValidationProvider, InvalidOperationExceptionFilterProvider],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
