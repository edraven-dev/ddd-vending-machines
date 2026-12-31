import {
  AggregateType,
  AtmAddedEvent,
  CashMoveEndedEvent,
  CashMoveStartedEvent,
  HeadOfficeBalanceChangedEvent,
  HeadOfficeDeletedEvent,
  MoneyLoadedEvent,
  MoneyUnloadedEvent,
  SnackMachineAddedEvent,
} from '@vending-machines/events';
import { AggregateRoot, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { CashMove, type CashMoveKind } from './cash-move';

export const MAX_MACHINES = 10;

export class HeadOffice extends AggregateRoot {
  balance: Currency = new Currency(0);
  cash: Money = Money.None;
  atmIds: readonly Id[];
  snackMachineIds: readonly Id[];
  readonly expiresAt: Date;

  constructor(id: Id, atmIds: readonly Id[], snackMachineIds: readonly Id[], expiresAt: Date) {
    super(id);
    this.atmIds = atmIds;
    this.snackMachineIds = snackMachineIds;
    this.expiresAt = expiresAt;
  }

  get hasExpired(): boolean {
    return this.expiresAt.getTime() <= Date.now();
  }

  hasAtm(atmId: Id): boolean {
    return this.atmIds.some((id) => id.equals(atmId));
  }

  hasSnackMachine(snackMachineId: Id): boolean {
    return this.snackMachineIds.some((id) => id.equals(snackMachineId));
  }

  assertCanAddAtm(): void {
    this.assertCanAddMachine(this.atmIds, 'ATMs');
  }

  addAtm(atmId: Id): void {
    this.assertCanAddAtm();
    this.atmIds = [...this.atmIds, atmId];
    this.apply(
      new AtmAddedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { atmId: atmId.value },
      }),
    );
  }

  assertCanAddSnackMachine(): void {
    this.assertCanAddMachine(this.snackMachineIds, 'snack machines');
  }

  addSnackMachine(snackMachineId: Id): void {
    this.assertCanAddSnackMachine();
    this.snackMachineIds = [...this.snackMachineIds, snackMachineId];
    this.apply(
      new SnackMachineAddedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { snackMachineId: snackMachineId.value },
      }),
    );
  }

  changeBalance(delta: Currency): void {
    this.balance = this.balance.add(delta);
    this.apply(
      new HeadOfficeBalanceChangedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { delta: delta.toString() },
      }),
    );
  }

  loadCash(cash: Money): void {
    this.cash = Money.add(this.cash, cash);
    this.apply(
      new MoneyLoadedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { loadedMoney: cash.toCoinsAndNotes() },
      }),
    );
  }

  unloadCash(): Money {
    const moneyToReturn = this.cash;
    this.cash = Money.None;
    this.apply(
      new MoneyUnloadedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { unloadedMoney: moneyToReturn.toCoinsAndNotes() },
      }),
    );
    return moneyToReturn;
  }

  startCashMove(kind: CashMoveKind, machineId: Id, money: Money): CashMove {
    const move = new CashMove(Id.generate(), kind, this.id, machineId, money, 1, new Date());
    this.apply(
      new CashMoveStartedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { cashMoveId: move.id.value, machineId: machineId.value },
      }),
    );
    return move;
  }

  endCashMove(move: CashMove): void {
    this.apply(
      new CashMoveEndedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.HeadOffice,
        payload: { cashMoveId: move.id.value, machineId: move.machineId.value },
      }),
    );
  }

  delete(): void {
    this.apply(
      new HeadOfficeDeletedEvent({ aggregateId: this.id, aggregateType: AggregateType.HeadOffice, payload: {} }),
    );
  }

  private assertCanAddMachine(machineIds: readonly Id[], name: string): void {
    // Its deletion may have started, and would miss the new machine
    if (this.hasExpired) {
      throw new InvalidOperationException('The head office has expired');
    }
    if (machineIds.length >= MAX_MACHINES) {
      throw new InvalidOperationException(`A head office can have at most ${MAX_MACHINES} ${name}`);
    }
  }
}
