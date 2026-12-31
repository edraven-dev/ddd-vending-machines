import type { Id } from '@vending-machines/shared';
import { SnackMachine } from './snack-machine';

export interface SnackMachineRepository {
  findOne(id: Id, options?: { lock?: boolean }): SnackMachine | null | Promise<SnackMachine | null>;
  /** Rejects with EntityAlreadyExistsException if there is a snack machine with this id already. */
  add(snackMachine: SnackMachine): void | Promise<void>;
  save(snackMachine: SnackMachine): void | Promise<void>;
  delete(snackMachine: SnackMachine): void | Promise<void>;
}

export const SnackMachineRepository = Symbol('SnackMachineRepository');
