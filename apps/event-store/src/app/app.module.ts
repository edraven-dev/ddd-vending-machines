import { Module } from '@nestjs/common';
import { AmqpHealthIndicator, AmqpModule } from '@vending-machines/events/amqp';
import { positiveIntegerFromEnv } from '@vending-machines/shared/env';
import { HealthModule } from '@vending-machines/shared/health';
import { DatabaseModule } from './database/database.module';
import { EventStoreModule } from './event-store/event-store.module';

@Module({
  imports: [
    AmqpModule.forRoot({
      appName: 'event-store',
      url: process.env.RABBITMQ_URL || 'amqp://rabbitmq:rabbitmq@localhost:5672',
      maxQueueLength: positiveIntegerFromEnv('AMQP_MAX_QUEUE_LENGTH', 100_000),
    }),
    DatabaseModule,
    EventStoreModule,
    HealthModule.forRoot([AmqpHealthIndicator]),
  ],
})
export class AppModule {}
