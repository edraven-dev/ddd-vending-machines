import type { Id } from '@vending-machines/shared';
import { HeadOffice } from './head-office';

export interface HeadOfficeRepository {
  findOne(id: Id, options?: { lock?: boolean }): HeadOffice | null | Promise<HeadOffice | null>;
  findByAtmId(atmId: Id): HeadOffice | null | Promise<HeadOffice | null>;
  findExpired(before: Date): HeadOffice[] | Promise<HeadOffice[]>;
  save(headOffice: HeadOffice): void | Promise<void>;
  delete(headOffice: HeadOffice): void | Promise<void>;
}

export const HeadOfficeRepository = Symbol('HeadOfficeRepository');
