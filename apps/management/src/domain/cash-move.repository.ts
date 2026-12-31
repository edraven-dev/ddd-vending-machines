import type { Id } from '@vending-machines/shared';
import { CashMove } from './cash-move';

export interface CashMoveRepository {
  findOne(id: Id, options?: { lock?: boolean }): CashMove | null | Promise<CashMove | null>;
  findByHeadOffice(headOfficeId: Id): CashMove[] | Promise<CashMove[]>;
  findStale(before: Date): CashMove[] | Promise<CashMove[]>;
  save(move: CashMove): void | Promise<void>;
  delete(move: CashMove): void | Promise<void>;
}

export const CashMoveRepository = Symbol('CashMoveRepository');
