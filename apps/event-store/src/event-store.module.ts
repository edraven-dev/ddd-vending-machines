import { Module } from '@nestjs/common';
import { EventStoreController } from './infrastructure/http/event-store.controller';
import { EventStoreConsumer } from './infrastructure/messaging/event-store.consumer';
import { LiveEvents } from './infrastructure/messaging/live-events';

@Module({
  controllers: [EventStoreController],
  providers: [EventStoreConsumer, LiveEvents],
})
export class EventStoreModule {}
