import { Module } from '@nestjs/common';
import { EventStoreConsumer } from './infrastructure/messaging/event-store.consumer';

@Module({
  providers: [EventStoreConsumer],
})
export class EventStoreModule {}
