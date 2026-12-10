export interface Outbox {
  persist(events: readonly object[]): void;
}

export const Outbox = Symbol('Outbox');
