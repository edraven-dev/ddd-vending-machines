import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { AmqpService } from '@vending-machines/events/amqp';
import { filter, merge, type Observable, ReplaySubject, Subject } from 'rxjs';
import { z } from 'zod';

// Only these two, so that a new kind of event needs no change here
const eventSchema = z.object({ eventType: z.string(), aggregateId: z.string() });

type DomainEvent = z.output<typeof eventSchema>;

@Injectable()
export class DomainEvents implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly events = new Subject<DomainEvent>();
  private readonly missed = new Subject<void>();
  private readonly stopped = new ReplaySubject<void>(1);

  /** Emits when the app stops, and when it may have missed events. */
  readonly interrupted = merge(this.missed, this.stopped);

  constructor(private readonly amqpService: AmqpService) {}

  onApplicationBootstrap(): void {
    this.amqpService.listen({
      routingKey: 'event.#',
      handler: (content) => this.events.next(eventSchema.parse(JSON.parse(content.toString()))),
      onListening: () => this.missed.next(),
    });
  }

  onModuleDestroy(): void {
    this.stopped.next();
  }

  of(aggregateIds: readonly string[]): Observable<DomainEvent> {
    return this.events.pipe(filter(({ aggregateId }) => aggregateIds.includes(aggregateId)));
  }
}
