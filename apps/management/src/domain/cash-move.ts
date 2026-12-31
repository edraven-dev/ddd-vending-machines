import { Entity, type Id, type Money } from '@vending-machines/shared';

export enum CashMoveKind {
  LoadToAtm = 'load-to-atm',
  UnloadFromSnackMachine = 'unload-from-snack-machine',
}

export class CashMove extends Entity {
  readonly kind: CashMoveKind;
  readonly headOfficeId: Id;
  readonly machineId: Id;
  readonly money: Money;
  attempts: number;
  lastAttemptAt: Date;

  constructor(
    id: Id,
    kind: CashMoveKind,
    headOfficeId: Id,
    machineId: Id,
    money: Money,
    attempts: number,
    lastAttemptAt: Date,
  ) {
    super(id);
    this.kind = kind;
    this.headOfficeId = headOfficeId;
    this.machineId = machineId;
    this.money = money;
    this.attempts = attempts;
    this.lastAttemptAt = lastAttemptAt;
  }

  attempted(at: Date): void {
    this.attempts += 1;
    this.lastAttemptAt = at;
  }

  toString(): string {
    return `Cash move ${this.id.value} (${this.kind}, head office ${this.headOfficeId.value}, machine ${this.machineId.value})`;
  }
}
