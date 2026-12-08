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
import { DatabaseModule } from './database/database.module';
import { SnackMachineModule } from './snack-machine/snack-machine.module';

const AppNameProvider: Provider = { provide: APP_NAME_TOKEN, useValue: 'snack-machine' };

@Global()
@Module({
  imports: [DatabaseModule, EventsModule, SnackMachineModule, HealthModule.forRoot([AmqpHealthIndicator])],
  providers: [AppNameProvider, ValidationProvider, InvalidOperationExceptionFilterProvider],
  exports: [AppNameProvider],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
