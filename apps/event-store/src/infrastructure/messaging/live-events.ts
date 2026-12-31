import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { AmqpService, type EventEnvelope, parseEventEnvelope } from '@vending-machines/events/amqp';
import { filter, merge, type Observable, ReplaySubject, Subject } from 'rxjs';

@Injectable()
export class LiveEvents implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly events = new Subject<EventEnvelope>();
  private readonly missed = new Subject<void>();
  private readonly stopped = new ReplaySubject<void>(1);

  /** Emits when the app stops, and when it may have missed events. */
  readonly interrupted = merge(this.missed, this.stopped);

  constructor(private readonly amqpService: AmqpService) {}

  onApplicationBootstrap(): void {
    this.amqpService.listen({
      routingKey: 'event.#',
      handler: (content) => this.events.next(parseEventEnvelope(content)),
      onListening: () => this.missed.next(),
    });
  }

  onModuleDestroy(): void {
    this.stopped.next();
  }

  of(aggregateIds: readonly string[]): Observable<EventEnvelope> {
    return this.events.pipe(filter(({ aggregateId }) => aggregateIds.includes(aggregateId)));
  }
}
