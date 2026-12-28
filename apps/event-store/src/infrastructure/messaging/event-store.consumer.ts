import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { AmqpService, parseEventEnvelope } from '@vending-machines/events/amqp';
import { EventStoreRepository } from '../../application/ports/event-store.repository';

@Injectable()
export class EventStoreConsumer implements OnApplicationBootstrap {
  constructor(
    private readonly amqpService: AmqpService,
    private readonly eventStoreRepository: EventStoreRepository,
  ) {}

  async onApplicationBootstrap() {
    await this.amqpService.subscribe({
      queue: 'q.event-store',
      routingKey: 'event.#',
      handler: (content) => this.storeEvent(content),
    });
  }

  async storeEvent(content: Buffer): Promise<void> {
    await this.eventStoreRepository.save(parseEventEnvelope(content));
  }
}
