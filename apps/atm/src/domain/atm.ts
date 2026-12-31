import { AggregateType, AtmDeletedEvent, BalanceChangedEvent, MoneyLoadedEvent } from '@vending-machines/events';
import { AggregateRoot, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';

export class Atm extends AggregateRoot {
  /** The database counts the ATMs. A new one has no number until it is read from there */
  number!: number;
  moneyInside = Money.None;
  moneyCharged = new Currency(0);

  loadMoney(money: Money): void {
    this.moneyInside = Money.add(this.moneyInside, money);
    this.apply(
      new MoneyLoadedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.Atm,
        payload: { loadedMoney: money.toCoinsAndNotes() },
      }),
    );
  }

  canTakeMoney(amount: Currency): string {
    if (amount <= new Currency(0)) {
      return 'Invalid amount';
    }

    if (this.moneyInside.amount.value < amount.value) {
      return 'Not enough money';
    }

    if (!this.moneyInside.canAllocate(amount)) {
      return 'Not enough change';
    }

    return String();
  }

  takeMoney(amount: Currency): void {
    const takeMoneyError = this.canTakeMoney(amount);
    if (takeMoneyError) {
      throw new InvalidOperationException(takeMoneyError);
    }

    const output = this.moneyInside.allocate(amount);
    this.moneyInside = Money.subtract(this.moneyInside, output);

    const amountWithCommission = this.calculateAmountWithCommission(amount);
    this.moneyCharged = amountWithCommission;

    this.apply(
      new BalanceChangedEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.Atm,
        payload: { delta: amountWithCommission.subtract(amount).toString() },
      }),
    );
  }

  private calculateAmountWithCommission(amount: Currency): Currency {
    // 1 %, rounded up to a cent. Counted in cents, because floating point adds a cent to some amounts
    return amount.add(Math.ceil(amount.intValue / 100) / 100);
  }

  delete(): void {
    this.apply(new AtmDeletedEvent({ aggregateId: this.id, aggregateType: AggregateType.Atm, payload: {} }));
  }
}
