import type { Id } from '@vending-machines/shared';

export interface AtmCreations {
  /** Returns the id recorded first, which is another one if the operation has already created an ATM */
  record(operationId: Id, atmId: Id): Id | Promise<Id>;
}

export const AtmCreations = Symbol('AtmCreations');
