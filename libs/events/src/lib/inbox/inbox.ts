export interface Inbox {
  tryRecord(consumer: string, eventId: string): boolean | Promise<boolean>;
  prune(olderThan: Date): number | Promise<number>;
}

export const Inbox = Symbol('Inbox');
