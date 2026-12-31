import type { Id } from '@vending-machines/shared';

export interface SnackMachineCreations {
  /** Returns the id recorded first, which is another one if the operation has already created a snack machine */
  record(operationId: Id, snackMachineId: Id): Id | Promise<Id>;
}

export const SnackMachineCreations = Symbol('SnackMachineCreations');
