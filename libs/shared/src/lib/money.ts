import Currency from 'currency.js';
import { InvalidOperationException } from './invalid-operation.exception';
import { ValueObject } from './value-object';

export type CoinsAndNotes = [number, number, number, number, number, number];

// In cents, in the order of CoinsAndNotes
const VALUES = [1, 10, 25, 100, 500, 2000];

// Largest first. If the rest doesn't add up, one piece less of this kind
const pick = (available: number[], cents: number, kind = 5): number[] | undefined => {
  if (kind < 0) {
    return cents === 0 ? [] : undefined;
  }
  const most = Math.min(Math.floor(cents / VALUES[kind]), available[kind]);
  for (const count of [most, most - 1]) {
    const smaller = count < 0 ? undefined : pick(available, cents - count * VALUES[kind], kind - 1);
    if (smaller) {
      return [...smaller, count];
    }
  }
  return undefined;
};

export class Money extends ValueObject {
  static readonly None = new Money(0, 0, 0, 0, 0, 0);
  static readonly Cent = new Money(1, 0, 0, 0, 0, 0);
  static readonly TenCent = new Money(0, 1, 0, 0, 0, 0);
  static readonly Quarter = new Money(0, 0, 1, 0, 0, 0);
  static readonly Dollar = new Money(0, 0, 0, 1, 0, 0);
  static readonly FiveDollar = new Money(0, 0, 0, 0, 1, 0);
  static readonly TwentyDollar = new Money(0, 0, 0, 0, 0, 1);

  readonly oneCentCount: number;
  readonly tenCentCount: number;
  readonly quarterCount: number;
  readonly oneDollarCount: number;
  readonly fiveDollarCount: number;
  readonly twentyDollarCount: number;

  get amount(): Currency {
    return new Currency(this.oneCentCount)
      .multiply(0.01)
      .add(new Currency(this.tenCentCount).multiply(0.1))
      .add(new Currency(this.quarterCount).multiply(0.25))
      .add(new Currency(this.oneDollarCount).multiply(1))
      .add(new Currency(this.fiveDollarCount).multiply(5))
      .add(new Currency(this.twentyDollarCount).multiply(20));
  }

  constructor(
    oneCentCount: number,
    tenCentCount: number,
    quarterCount: number,
    oneDollarCount: number,
    fiveDollarCount: number,
    twentyDollarCount: number,
  ) {
    super();

    const coinAndNoteCounters = [
      oneCentCount,
      tenCentCount,
      quarterCount,
      oneDollarCount,
      fiveDollarCount,
      twentyDollarCount,
    ];
    if (coinAndNoteCounters.some((amount) => amount < 0)) {
      throw new InvalidOperationException('Money components cannot be negative');
    }

    this.oneCentCount = oneCentCount;
    this.tenCentCount = tenCentCount;
    this.quarterCount = quarterCount;
    this.oneDollarCount = oneDollarCount;
    this.fiveDollarCount = fiveDollarCount;
    this.twentyDollarCount = twentyDollarCount;
  }

  static add(money1: Money, money2: Money): Money {
    return new Money(
      money1.oneCentCount + money2.oneCentCount,
      money1.tenCentCount + money2.tenCentCount,
      money1.quarterCount + money2.quarterCount,
      money1.oneDollarCount + money2.oneDollarCount,
      money1.fiveDollarCount + money2.fiveDollarCount,
      money1.twentyDollarCount + money2.twentyDollarCount,
    );
  }

  static subtract(money1: Money, money2: Money): Money {
    return new Money(
      money1.oneCentCount - money2.oneCentCount,
      money1.tenCentCount - money2.tenCentCount,
      money1.quarterCount - money2.quarterCount,
      money1.oneDollarCount - money2.oneDollarCount,
      money1.fiveDollarCount - money2.fiveDollarCount,
      money1.twentyDollarCount - money2.twentyDollarCount,
    );
  }

  static multiply(money: Money, multiplier: number): Money {
    return new Money(
      money.oneCentCount * multiplier,
      money.tenCentCount * multiplier,
      money.quarterCount * multiplier,
      money.oneDollarCount * multiplier,
      money.fiveDollarCount * multiplier,
      money.twentyDollarCount * multiplier,
    );
  }

  protected equalsCore(other: Money): boolean {
    return (
      this.oneCentCount === other.oneCentCount &&
      this.tenCentCount === other.tenCentCount &&
      this.quarterCount === other.quarterCount &&
      this.oneDollarCount === other.oneDollarCount &&
      this.fiveDollarCount === other.fiveDollarCount &&
      this.twentyDollarCount === other.twentyDollarCount
    );
  }

  canAllocate(amount: Currency): boolean {
    return pick(this.toCoinsAndNotes(), amount.intValue) !== undefined;
  }

  allocate(amount: Currency): Money {
    const pieces = pick(this.toCoinsAndNotes(), amount.intValue);
    if (!pieces) {
      throw new InvalidOperationException('Amount cannot be allocated');
    }
    const [oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount] = pieces;
    return new Money(oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount);
  }

  toCoinsAndNotes(): CoinsAndNotes {
    return [
      this.oneCentCount,
      this.tenCentCount,
      this.quarterCount,
      this.oneDollarCount,
      this.fiveDollarCount,
      this.twentyDollarCount,
    ];
  }
}
