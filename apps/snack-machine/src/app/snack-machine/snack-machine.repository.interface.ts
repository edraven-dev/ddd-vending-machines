import type { Id } from '@vending-machines/shared';
import { SnackMachine } from './snack-machine';

export interface SnackMachineRepository {
  exists(id: Id): boolean | Promise<boolean>;
  findOne(id: Id, options?: { lock?: boolean }): SnackMachine | null | Promise<SnackMachine | null>;
  save(snackMachine: SnackMachine): void | Promise<void>;
  delete(snackMachine: SnackMachine): void | Promise<void>;
}

export const SnackMachineRepository = Symbol('SnackMachineRepository');
