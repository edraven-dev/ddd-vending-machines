import type { Id, Money } from '@vending-machines/shared';

export interface MoneyUnloads {
  find(operationId: Id): Promise<Money | null>;
  record(operationId: Id, snackMachineId: Id, money: Money): Promise<void>;
}

export const MoneyUnloads = Symbol('MoneyUnloads');
