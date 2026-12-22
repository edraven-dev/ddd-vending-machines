import type { Id } from '@vending-machines/shared';

export interface MoneyLoads {
  exists(operationId: Id): boolean | Promise<boolean>;
  tryRecord(operationId: Id, atmId: Id): boolean | Promise<boolean>;
}

export const MoneyLoads = Symbol('MoneyLoads');
