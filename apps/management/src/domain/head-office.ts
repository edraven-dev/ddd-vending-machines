import { AggregateType, HeadOfficeDeletedEvent } from '@vending-machines/events';
import { AggregateRoot, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';

/** Of each kind */
export const MAX_MACHINES = 10;

export class HeadOffice extends AggregateRoot {
  balance: Currency = new Currency(0);
  cash: Money = Money.None;
  atmIds: readonly Id[];
  snackMachineIds: readonly Id[];
  /** The machines that are being added. They may exist already, even if the last try failed. */
  pendingAtmId: Id | null = null;
  pendingSnackMachineId: Id | null = null;
  expiresAt: Date;

  constructor(id: Id, atmIds: readonly Id[], snackMachineIds: readonly Id[], expiresAt: Date) {
    super(id);
    this.atmIds = atmIds;
    this.snackMachineIds = snackMachineIds;
    this.expiresAt = expiresAt;
  }

  hasAtm(atmId: Id): boolean {
    return this.atmIds.some((id) => id.equals(atmId));
  }

  hasSnackMachine(snackMachineId: Id): boolean {
    return this.snackMachineIds.some((id) => id.equals(snackMachineId));
  }

  /** Returns the id to create the ATM with. It stays the same until the ATM is added. */
  startAddingAtm(): Id {
    this.assertCanAdd(this.atmIds, 'ATMs');
    this.pendingAtmId ??= Id.generate();
    return this.pendingAtmId;
  }

  finishAddingAtm(atmId: Id): void {
    // Another request has added it, and the pending id may belong to the next ATM by now
    if (this.hasAtm(atmId)) {
      return;
    }

    this.atmIds = [...this.atmIds, atmId];
    this.pendingAtmId = null;
  }

  /** Returns the id to create the snack machine with. It stays the same until the snack machine is added. */
  startAddingSnackMachine(): Id {
    this.assertCanAdd(this.snackMachineIds, 'snack machines');
    this.pendingSnackMachineId ??= Id.generate();
    return this.pendingSnackMachineId;
  }

  finishAddingSnackMachine(snackMachineId: Id): void {
    // Another request has added it, and the pending id may belong to the next snack machine by now
    if (this.hasSnackMachine(snackMachineId)) {
      return;
    }

    this.snackMachineIds = [...this.snackMachineIds, snackMachineId];
    this.pendingSnackMachineId = null;
  }

  expire(): void {
    this.expiresAt = new Date();
  }

  changeBalance(delta: Currency): void {
    this.balance = this.balance.add(delta);
  }

  loadCash(cash: Money): void {
    this.cash = Money.add(this.cash, cash);
  }

  unloadCash(): Money {
    const moneyToReturn = this.cash;
    this.cash = Money.None;
    return moneyToReturn;
  }

  delete(): void {
    this.apply(
      new HeadOfficeDeletedEvent({ aggregateId: this.id, aggregateType: AggregateType.HeadOffice, payload: {} }),
    );
  }

  private assertCanAdd(machineIds: readonly Id[], machines: string): void {
    if (this.expiresAt <= new Date()) {
      throw new InvalidOperationException('The head office has expired');
    }
    if (machineIds.length >= MAX_MACHINES) {
      throw new InvalidOperationException(`A head office can have at most ${MAX_MACHINES} ${machines}`);
    }
  }
}
