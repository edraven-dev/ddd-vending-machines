import { Module } from '@nestjs/common';
import { AmqpHealthIndicator, AmqpModule } from '@vending-machines/events/amqp';
import { HealthModule } from '@vending-machines/shared/health';
import { DatabaseModule } from './database/database.module';
import { EventStoreModule } from './event-store/event-store.module';

@Module({
  imports: [AmqpModule.forRoot(), DatabaseModule, EventStoreModule, HealthModule.forRoot([AmqpHealthIndicator])],
})
export class AppModule {}
