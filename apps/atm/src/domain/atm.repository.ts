import type { Id } from '@vending-machines/shared';
import { Atm } from './atm';

export interface AtmRepository {
  findOne(id: Id, options?: { lock?: boolean }): Atm | null | Promise<Atm | null>;
  add(atm: Atm): void | Promise<void>;
  save(atm: Atm): void | Promise<void>;
  delete(atm: Atm): void | Promise<void>;
}

export const AtmRepository = Symbol('AtmRepository');
