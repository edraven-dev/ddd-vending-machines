import { AggregateType, AtmDeletedEvent, EventType, MoneyLoadedEvent } from '@vending-machines/events';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { Atm } from '../../domain/atm';

describe('Atm', () => {
  describe('#loadMoney', () => {
    it('should add money to money inside', () => {
      const atm = new Atm(Id.generate());
      atm.moneyInside = Money.Dollar;

      atm.loadMoney(Money.Dollar);

      expect(atm.moneyInside).toEqual(Money.add(Money.Dollar, Money.Dollar));
    });

    it('should apply MoneyLoadedEvent with the money loaded, not the money inside', () => {
      const atm = new Atm(Id.generate());
      atm.moneyInside = Money.Dollar;
      const spy = vi.spyOn(atm, 'apply');

      atm.loadMoney(Money.Quarter);

      expect(spy).toHaveBeenCalledWith(expect.any(MoneyLoadedEvent));
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: atm.id.value,
          aggregateType: AggregateType.Atm,
          payload: { loadedMoney: Money.Quarter.toCoinsAndNotes() },
        }),
      );
    });
  });

  describe('#takeMoney', () => {
    it('should exchange money with a fee', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(Money.add(Money.Dollar, Money.TenCent));

      atm.takeMoney(new Currency(1.0));

      expect(atm.moneyInside).toEqual(Money.TenCent);
      expect(atm.moneyCharged).toEqual(new Currency(1.01));
    });

    it('should take at least one cent as fee', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(Money.Cent);

      atm.takeMoney(new Currency(0.01));

      expect(atm.moneyCharged).toEqual(new Currency(0.02));
    });

    it('should round the fee up to the nearest cent', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(Money.add(Money.Dollar, Money.TenCent));

      atm.takeMoney(new Currency(1.1));

      expect(atm.moneyCharged).toEqual(new Currency(1.12));
    });

    it('should correctly calculate fractions modulo', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(Money.TwentyDollar);

      atm.takeMoney(new Currency(20));

      expect(atm.moneyCharged).toEqual(new Currency(20.2));
    });

    it.each([
      { amount: 7, charged: 7.07 },
      { amount: 14, charged: 14.14 },
      { amount: 55, charged: 55.55 },
    ])('should charge $charged for $amount, not a cent more', ({ amount, charged }) => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(new Money(0, 0, 0, 10, 10, 10));

      atm.takeMoney(new Currency(amount));

      expect(atm.moneyCharged).toEqual(new Currency(charged));
    });

    it('should throw when taking negative amount', async () => {
      const atm = new Atm(Id.generate());

      expect(() => atm.takeMoney(new Currency(-1))).toThrow('Invalid amount');
    });

    it('should throw when taking zero amount', async () => {
      const atm = new Atm(Id.generate());

      expect(() => atm.takeMoney(new Currency(0))).toThrow('Invalid amount');
    });

    it('should throw when taking more money than inside', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(Money.Dollar);

      expect(() => atm.takeMoney(new Currency(2))).toThrow('Not enough money');
    });

    it('should throw when taking money that cannot be allocated', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(Money.Dollar);

      expect(() => atm.takeMoney(new Currency(0.1))).toThrow('Not enough change');
    });

    it('should apply MoneyTakenEvent', async () => {
      const atm = new Atm(Id.generate());
      atm.loadMoney(new Money(0, 0, 0, 3, 1, 1));
      atm.uncommit();

      atm.takeMoney(new Currency('7.00'));

      expect(atm.getUncommittedEvents()).toEqual([
        {
          eventId: expect.any(String),
          eventType: EventType.MoneyTaken,
          schemaVersion: 1,
          timestamp: expect.any(Date),
          aggregateId: atm.id.value,
          aggregateType: AggregateType.Atm,
          payload: { takenMoney: [0, 0, 0, 2, 1, 0], fee: '0.07' },
        },
      ]);
    });
  });

  describe('#delete', () => {
    it('should apply AtmDeletedEvent', () => {
      const atm = new Atm(Id.generate());
      const spy = vi.spyOn(atm, 'apply');

      atm.delete();

      expect(spy).toHaveBeenCalledWith(expect.any(AtmDeletedEvent));
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: atm.id.value,
          aggregateType: AggregateType.Atm,
        }),
      );
    });
  });
});
