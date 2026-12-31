import type { Id, Money } from '@vending-machines/shared';

/**
 * Rejects with EntityNotFoundException or InvalidOperationException if the atm refused the call.
 * After any other error it is unknown whether the call took effect.
 */
export interface AtmGateway {
  create(operationId: Id): Promise<Id>;
  delete(id: Id): Promise<void>;
  loadMoney(id: Id, money: Money, operationId: Id): Promise<void>;
}

export const AtmGateway = Symbol('AtmGateway');
