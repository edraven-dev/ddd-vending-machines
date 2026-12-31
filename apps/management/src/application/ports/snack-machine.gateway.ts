import type { CoinsAndNotes, Id } from '@vending-machines/shared';

/**
 * Rejects with EntityNotFoundException or InvalidOperationException if the snack machine refused the call.
 * After any other error it is unknown whether the call took effect.
 */
export interface SnackMachineGateway {
  /** Also resolves if a snack machine with this id exists already. */
  create(id: Id, number: number): Promise<void>;
  delete(id: Id): Promise<void>;
  /** Returns what the snack machine answered, which may not be valid Money. */
  unloadMoney(id: Id, operationId: Id): Promise<CoinsAndNotes>;
}

export const SnackMachineGateway = Symbol('SnackMachineGateway');
