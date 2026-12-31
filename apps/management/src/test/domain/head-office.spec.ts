import { AggregateType, EventType, HeadOfficeDeletedEvent } from '@vending-machines/events';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { CashMove, CashMoveKind } from '../../domain/cash-move';
import { HeadOffice } from '../../domain/head-office';

describe('HeadOffice', () => {
  const firstAtmId = Id.generate();
  const secondAtmId = Id.generate();
  const firstSnackMachineId = Id.generate();
  const secondSnackMachineId = Id.generate();
  const aHeadOffice = (expiresAt = new Date()) =>
    new HeadOffice(Id.generate(), [firstAtmId, secondAtmId], [firstSnackMachineId, secondSnackMachineId], expiresAt);
  const eventsOf = (headOffice: HeadOffice) =>
    headOffice.getUncommittedEvents().map((event) => {
      expect(event).toMatchObject({ aggregateId: headOffice.id.value, aggregateType: AggregateType.HeadOffice });
      return event;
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

  describe.each([
    {
      name: 'an ATM',
      machines: 'ATMs',
      withMachines: (ids: Id[], expiresAt: Date) => new HeadOffice(Id.generate(), ids, [Id.generate()], expiresAt),
      idsOf: ({ atmIds }: HeadOffice) => atmIds,
      add: (headOffice: HeadOffice, id: Id) => headOffice.addAtm(id),
      assertCanAdd: (headOffice: HeadOffice) => headOffice.assertCanAddAtm(),
      eventOf: (id: Id) => ({ eventType: EventType.AtmAdded, payload: { atmId: id.value } }),
    },
    {
      name: 'a snack machine',
      machines: 'snack machines',
      withMachines: (ids: Id[], expiresAt: Date) => new HeadOffice(Id.generate(), [Id.generate()], ids, expiresAt),
      idsOf: ({ snackMachineIds }: HeadOffice) => snackMachineIds,
      add: (headOffice: HeadOffice, id: Id) => headOffice.addSnackMachine(id),
      assertCanAdd: (headOffice: HeadOffice) => headOffice.assertCanAddSnackMachine(),
      eventOf: (id: Id) => ({ eventType: EventType.SnackMachineAdded, payload: { snackMachineId: id.value } }),
    },
  ])('adding $name', ({ machines, withMachines, idsOf, add, assertCanAdd, eventOf }) => {
    const inAMinute = new Date(Date.now() + 60_000);
    const newId = Id.generate();
    const idsOfMachines = (count: number) => Array.from({ length: count }, () => Id.generate());

    it('should add the 10th one after the others', () => {
      const ids = idsOfMachines(9);
      const headOffice = withMachines(ids, inAMinute);

      expect(() => assertCanAdd(headOffice)).not.toThrow();
      add(headOffice, newId);

      expect(idsOf(headOffice)).toEqual([...ids, newId]);
      expect(eventsOf(headOffice)).toMatchObject([eventOf(newId)]);
    });

    it.each([
      { kind: 'full', count: 10, expiresAt: inAMinute, message: `A head office can have at most 10 ${machines}` },
      { kind: 'expired', count: 1, expiresAt: new Date(), message: 'The head office has expired' },
    ])('should refuse it when the head office is $kind', ({ count, expiresAt, message }) => {
      const ids = idsOfMachines(count);
      const headOffice = withMachines(ids, expiresAt);

      expect(() => assertCanAdd(headOffice)).toThrow(new InvalidOperationException(message));
      expect(() => add(headOffice, newId)).toThrow(new InvalidOperationException(message));

      expect(idsOf(headOffice)).toEqual(ids);
      expect(eventsOf(headOffice)).toEqual([]);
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
      expect(eventsOf(headOffice)).toMatchObject([
        { eventType: EventType.HeadOfficeBalanceChanged, payload: { delta: '10.00' } },
      ]);
    });
  });

  describe('#loadCash', () => {
    it('should add money to cash', () => {
      const headOffice = aHeadOffice();
      headOffice.cash = new Money(1, 1, 1, 1, 1, 1);

      headOffice.loadCash(new Money(1, 0, 0, 1, 0, 0));

      expect(headOffice.cash).toEqual(new Money(2, 1, 1, 2, 1, 1));
      expect(eventsOf(headOffice)).toMatchObject([
        { eventType: EventType.MoneyLoaded, payload: { loadedMoney: [1, 0, 0, 1, 0, 0] } },
      ]);
    });
  });

  describe('#unloadCash', () => {
    it('should return cash and set it to None', () => {
      const headOffice = aHeadOffice();
      headOffice.cash = new Money(1, 1, 1, 1, 1, 1);

      const result = headOffice.unloadCash();

      expect(result).toEqual(new Money(1, 1, 1, 1, 1, 1));
      expect(headOffice.cash).toEqual(Money.None);
      expect(eventsOf(headOffice)).toMatchObject([
        { eventType: EventType.MoneyUnloaded, payload: { unloadedMoney: [1, 1, 1, 1, 1, 1] } },
      ]);
    });

    it('should return None if cash is None', () => {
      const headOffice = aHeadOffice();
      headOffice.cash = Money.None;

      const result = headOffice.unloadCash();

      expect(result).toEqual(Money.None);
      expect(headOffice.cash).toEqual(Money.None);
    });
  });

  describe('#startCashMove', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('should return a new move whose first attempt starts now', () => {
      const now = new Date('2026-12-10T12:00:00.000Z');
      vi.useFakeTimers({ now, toFake: ['Date'] });
      const headOffice = aHeadOffice();

      const move = headOffice.startCashMove(CashMoveKind.LoadToAtm, firstAtmId, Money.Dollar);

      expect(move).toEqual(
        new CashMove(expect.any(Id), CashMoveKind.LoadToAtm, headOffice.id, firstAtmId, Money.Dollar, 1, now),
      );
      expect(eventsOf(headOffice)).toMatchObject([
        { eventType: EventType.CashMoveStarted, payload: { cashMoveId: move.id.value, machineId: firstAtmId.value } },
      ]);
    });
  });

  describe('#endCashMove', () => {
    it('should say which move of which machine has ended', () => {
      const headOffice = aHeadOffice();
      const move = headOffice.startCashMove(CashMoveKind.UnloadFromSnackMachine, firstSnackMachineId, Money.None);
      headOffice.uncommit();

      headOffice.endCashMove(move);

      expect(eventsOf(headOffice)).toMatchObject([
        {
          eventType: EventType.CashMoveEnded,
          payload: { cashMoveId: move.id.value, machineId: firstSnackMachineId.value },
        },
      ]);
    });
  });
});
