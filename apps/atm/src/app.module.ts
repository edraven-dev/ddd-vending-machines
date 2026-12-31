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
import { AtmModule } from './atm.module';
import { type AtmEnv, atmEnv } from './config/atm.env';
import { DatabaseModule } from './infrastructure/persistence/database.module';

@Module({
  imports: [
    ConfigModule.forRoot(atmEnv),
    LoggerModule,
    DatabaseModule,
    EventsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AtmEnv, true>) => ({
        appName: 'atm',
        url: config.get('RABBITMQ_URL', { infer: true }),
      }),
    }),
    OutboxRelayModule.forRoot(),
    AtmModule,
    HealthModule.forRoot([DatabaseHealthIndicator]),
  ],
  providers: [ValidationProvider, DomainExceptionFilterProvider, GrpcLogger, TelemetryShutdown],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).exclude('health/{*splat}').forRoutes('{*splat}');
  }
}
