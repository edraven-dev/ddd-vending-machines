import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext } from '@mikro-orm/decorators/legacy';
import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { AmqpService, parseEventEnvelope } from '@vending-machines/events/amqp';
import { EventStoreRepository } from '../../application/ports/event-store.repository';

@Injectable()
export class EventStoreService implements OnApplicationBootstrap {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext()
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

  @CreateRequestContext()
  async storeEvent(content: Buffer): Promise<void> {
    await this.eventStoreRepository.save(parseEventEnvelope(content));
  }
}
