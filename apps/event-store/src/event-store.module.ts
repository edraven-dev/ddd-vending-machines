import { Module } from '@nestjs/common';
import { EventStoreService } from './infrastructure/messaging/event-store.service';

@Module({
  providers: [EventStoreService],
})
export class EventStoreModule {}
