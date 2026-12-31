import type { Id } from '@vending-machines/shared';
import { SnackMachine } from './snack-machine';

export interface SnackMachineRepository {
  findOne(id: Id, options?: { lock?: boolean }): SnackMachine | null | Promise<SnackMachine | null>;
  add(snackMachine: SnackMachine): void | Promise<void>;
  save(snackMachine: SnackMachine): void | Promise<void>;
  delete(snackMachine: SnackMachine): void | Promise<void>;
}

export const SnackMachineRepository = Symbol('SnackMachineRepository');
