import { AggregateType, AtmDeletedEvent, MoneyLoadedEvent, MoneyTakenEvent } from '@vending-machines/events';
import { AggregateRoot, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';

export class Atm extends AggregateRoot {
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

    const fee = this.calculateFee(amount);
    this.moneyCharged = amount.add(fee);

    this.apply(
      new MoneyTakenEvent({
        aggregateId: this.id,
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: output.toCoinsAndNotes(), fee: fee.toString() },
      }),
    );
  }

  private calculateFee(amount: Currency): Currency {
    // 1 %, rounded up to a cent. Counted in cents, because floating point adds a cent to some amounts
    return new Currency(Math.ceil(amount.intValue / 100) / 100);
  }

  delete(): void {
    this.apply(new AtmDeletedEvent({ aggregateId: this.id, aggregateType: AggregateType.Atm, payload: {} }));
  }
}
