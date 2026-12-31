import { AggregateType, HeadOfficeDeletedEvent } from '@vending-machines/events';
import { AggregateRoot, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';

export const MAX_MACHINES = 10;

export class HeadOffice extends AggregateRoot {
  balance: Currency = new Currency(0);
  cash: Money = Money.None;
  atmIds: readonly Id[];
  snackMachineIds: readonly Id[];
  pendingAtmOperationId: Id | null = null;
  pendingSnackMachineOperationId: Id | null = null;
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

  startAddingAtm(): Id {
    this.assertCanAdd(this.atmIds, 'ATMs');
    this.pendingAtmOperationId ??= Id.generate();
    return this.pendingAtmOperationId;
  }

  finishAddingAtm(atmId: Id): void {
    if (this.hasAtm(atmId)) {
      return;
    }

    this.atmIds = [...this.atmIds, atmId];
    this.pendingAtmOperationId = null;
  }

  startAddingSnackMachine(): Id {
    this.assertCanAdd(this.snackMachineIds, 'snack machines');
    this.pendingSnackMachineOperationId ??= Id.generate();
    return this.pendingSnackMachineOperationId;
  }

  finishAddingSnackMachine(snackMachineId: Id): void {
    if (this.hasSnackMachine(snackMachineId)) {
      return;
    }

    this.snackMachineIds = [...this.snackMachineIds, snackMachineId];
    this.pendingSnackMachineOperationId = null;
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
