import { AggregateType, HeadOfficeDeletedEvent } from '@vending-machines/events';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { HeadOffice } from '../../domain/head-office';

describe('HeadOffice', () => {
  const firstAtmId = Id.generate();
  const secondAtmId = Id.generate();
  const firstSnackMachineId = Id.generate();
  const secondSnackMachineId = Id.generate();
  const tomorrow = new Date(Date.now() + 86_400_000);
  const aHeadOffice = (expiresAt = new Date()) =>
    new HeadOffice(Id.generate(), [firstAtmId, secondAtmId], [firstSnackMachineId, secondSnackMachineId], expiresAt);

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('#hasAtm', () => {
    it('should return true for each owned atm id, given as a separate but equal Id', () => {
      const headOffice = aHeadOffice();

      expect(headOffice.hasAtm(Id.from(firstAtmId.value))).toBe(true);
      expect(headOffice.hasAtm(Id.from(secondAtmId.value))).toBe(true);
    });

    it('should return false for an id that is not one of its atms', () => {
      const headOffice = aHeadOffice();

      expect(headOffice.hasAtm(Id.generate())).toBe(false);
      expect(headOffice.hasAtm(firstSnackMachineId)).toBe(false);
    });
  });

  describe('#hasSnackMachine', () => {
    it('should return true for each owned snack machine id, given as a separate but equal Id', () => {
      const headOffice = aHeadOffice();

      expect(headOffice.hasSnackMachine(Id.from(firstSnackMachineId.value))).toBe(true);
      expect(headOffice.hasSnackMachine(Id.from(secondSnackMachineId.value))).toBe(true);
    });

    it('should return false for an id that is not one of its snack machines', () => {
      const headOffice = aHeadOffice();

      expect(headOffice.hasSnackMachine(Id.generate())).toBe(false);
      expect(headOffice.hasSnackMachine(firstAtmId)).toBe(false);
    });
  });

  describe('#startAddingAtm', () => {
    it('should return a new id and the next number, the same ones until the atm is added, and not list it yet', () => {
      const headOffice = aHeadOffice(tomorrow);

      const atm = headOffice.startAddingAtm();

      expect(atm).toStrictEqual({ id: headOffice.pendingAtmId, number: 3 });
      expect(headOffice.startAddingAtm()).toStrictEqual(atm);
      expect(headOffice.atmIds).toStrictEqual([firstAtmId, secondAtmId]);
    });

    it('should allow a 10th atm and refuse an 11th', () => {
      const headOffice = aHeadOffice(tomorrow);
      headOffice.atmIds = Array.from({ length: 9 }, () => Id.generate());
      headOffice.finishAddingAtm(headOffice.startAddingAtm().id);

      expect(headOffice.atmIds).toHaveLength(10);
      expect(() => headOffice.startAddingAtm()).toThrow(
        new InvalidOperationException('A head office can have at most 10 ATMs'),
      );
      expect(headOffice.pendingAtmId).toBeNull();
    });

    it('should refuse an atm once the head office has expired', () => {
      const headOffice = aHeadOffice(new Date());

      expect(() => headOffice.startAddingAtm()).toThrow(new InvalidOperationException('The head office has expired'));
      expect(headOffice.pendingAtmId).toBeNull();
    });
  });

  describe('#finishAddingAtm', () => {
    it('should list the atm last and leave none pending', () => {
      const headOffice = aHeadOffice(tomorrow);
      const { id } = headOffice.startAddingAtm();

      headOffice.finishAddingAtm(id);

      expect(headOffice.atmIds).toStrictEqual([firstAtmId, secondAtmId, id]);
      expect(headOffice.pendingAtmId).toBeNull();
    });

    it('should change nothing if the atm is listed already, even if the next one is pending', () => {
      const headOffice = aHeadOffice(tomorrow);
      const { id: nextAtmId } = headOffice.startAddingAtm();

      headOffice.finishAddingAtm(Id.from(secondAtmId.value));

      expect(headOffice.atmIds).toStrictEqual([firstAtmId, secondAtmId]);
      expect(headOffice.pendingAtmId).toBe(nextAtmId);
    });
  });

  describe('#startAddingSnackMachine', () => {
    it('should return a new id and the next number, the same ones until the snack machine is added, and not list it yet', () => {
      const headOffice = aHeadOffice(tomorrow);

      const snackMachine = headOffice.startAddingSnackMachine();

      expect(snackMachine).toStrictEqual({ id: headOffice.pendingSnackMachineId, number: 3 });
      expect(headOffice.startAddingSnackMachine()).toStrictEqual(snackMachine);
      expect(headOffice.snackMachineIds).toStrictEqual([firstSnackMachineId, secondSnackMachineId]);
    });

    it('should allow a 10th snack machine and refuse an 11th', () => {
      const headOffice = aHeadOffice(tomorrow);
      headOffice.snackMachineIds = Array.from({ length: 9 }, () => Id.generate());
      headOffice.finishAddingSnackMachine(headOffice.startAddingSnackMachine().id);

      expect(headOffice.snackMachineIds).toHaveLength(10);
      expect(() => headOffice.startAddingSnackMachine()).toThrow(
        new InvalidOperationException('A head office can have at most 10 snack machines'),
      );
      expect(headOffice.pendingSnackMachineId).toBeNull();
    });

    it('should refuse a snack machine once the head office has expired', () => {
      const headOffice = aHeadOffice(new Date());

      expect(() => headOffice.startAddingSnackMachine()).toThrow(
        new InvalidOperationException('The head office has expired'),
      );
      expect(headOffice.pendingSnackMachineId).toBeNull();
    });
  });

  describe('#finishAddingSnackMachine', () => {
    it('should list the snack machine last and leave none pending', () => {
      const headOffice = aHeadOffice(tomorrow);
      const { id } = headOffice.startAddingSnackMachine();

      headOffice.finishAddingSnackMachine(id);

      expect(headOffice.snackMachineIds).toStrictEqual([firstSnackMachineId, secondSnackMachineId, id]);
      expect(headOffice.pendingSnackMachineId).toBeNull();
    });

    it('should change nothing if the snack machine is listed already, even if the next one is pending', () => {
      const headOffice = aHeadOffice(tomorrow);
      const { id: nextSnackMachineId } = headOffice.startAddingSnackMachine();

      headOffice.finishAddingSnackMachine(Id.from(secondSnackMachineId.value));

      expect(headOffice.snackMachineIds).toStrictEqual([firstSnackMachineId, secondSnackMachineId]);
      expect(headOffice.pendingSnackMachineId).toBe(nextSnackMachineId);
    });
  });

  describe('#expire', () => {
    it('should set expiresAt to the current time', () => {
      const now = new Date('2026-11-13T12:00:00.000Z');
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const headOffice = aHeadOffice(new Date('2026-11-14T12:00:00.000Z'));

      headOffice.expire();

      expect(headOffice.expiresAt).toStrictEqual(now);
    });
  });

  describe('#delete', () => {
    it('should apply HeadOfficeDeletedEvent', () => {
      const headOffice = aHeadOffice();
      const apply = vi.spyOn(headOffice, 'apply');

      headOffice.delete();

      expect(apply).toHaveBeenCalledWith(expect.any(HeadOfficeDeletedEvent));
      expect(apply).toHaveBeenCalledWith(
        expect.objectContaining({ aggregateId: headOffice.id.value, aggregateType: AggregateType.HeadOffice }),
      );
    });
  });

  describe('#changeBalance', () => {
    it('should add amount to the balance', () => {
      const headOffice = aHeadOffice();
      headOffice.balance = new Currency(10);

      headOffice.changeBalance(new Currency(10));

      expect(headOffice.balance).toEqual(new Currency(20));
    });
  });

  describe('#loadCash', () => {
    it('should add money to cash', () => {
      const headOffice = aHeadOffice();
      headOffice.cash = new Money(1, 1, 1, 1, 1, 1);

      headOffice.loadCash(new Money(1, 1, 1, 1, 1, 1));

      expect(headOffice.cash).toEqual(new Money(2, 2, 2, 2, 2, 2));
    });
  });

  describe('#unloadCash', () => {
    it('should return cash and set it to None', () => {
      const headOffice = aHeadOffice();
      headOffice.cash = new Money(1, 1, 1, 1, 1, 1);

      const result = headOffice.unloadCash();

      expect(result).toEqual(new Money(1, 1, 1, 1, 1, 1));
      expect(headOffice.cash).toEqual(Money.None);
    });

    it('should return None if cash is None', () => {
      const headOffice = aHeadOffice();
      headOffice.cash = Money.None;

      const result = headOffice.unloadCash();

      expect(result).toEqual(Money.None);
      expect(headOffice.cash).toEqual(Money.None);
    });
  });
});
