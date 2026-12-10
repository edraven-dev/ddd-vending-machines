import { Entity } from './entity';

export abstract class AggregateRoot<TEvent extends object = object> extends Entity {
  readonly #events: TEvent[] = [];

  apply(event: TEvent): void {
    this.#events.push(event);
  }

  getUncommittedEvents(): readonly TEvent[] {
    return [...this.#events];
  }

  uncommit(): void {
    this.#events.length = 0;
  }
}
