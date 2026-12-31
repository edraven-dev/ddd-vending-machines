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
import { type SnackMachineEnv, snackMachineEnv } from './config/snack-machine.env';
import { DatabaseModule } from './infrastructure/persistence/database.module';
import { SnackMachineModule } from './snack-machine.module';

@Module({
  imports: [
    ConfigModule.forRoot(snackMachineEnv),
    LoggerModule,
    DatabaseModule,
    EventsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<SnackMachineEnv, true>) => ({
        appName: 'snack-machine',
        url: config.get('RABBITMQ_URL', { infer: true }),
      }),
    }),
    OutboxRelayModule.forRoot(),
    SnackMachineModule,
    HealthModule.forRoot([DatabaseHealthIndicator]),
  ],
  providers: [ValidationProvider, DomainExceptionFilterProvider, GrpcLogger, TelemetryShutdown],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
