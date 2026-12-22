import { Id, Money } from '@vending-machines/shared';
import { CashMove, CashMoveKind } from '../../../app/management/cash-move';

describe('CashMove', () => {
  const id = Id.generate();
  const headOfficeId = Id.generate();
  const atmId = Id.generate();
  const createdAt = new Date('2026-12-10T12:00:00.000Z');
  const aLoadMove = (attempts = 0, lastAttemptAt = createdAt) =>
    new CashMove(id, CashMoveKind.LoadToAtm, headOfficeId, atmId, new Money(1, 2, 3, 4, 5, 6), attempts, lastAttemptAt);

  it('should name its kinds after the moves they stand for', () => {
    expect(CashMoveKind.LoadToAtm).toBe('load-to-atm');
    expect(CashMoveKind.UnloadFromSnackMachine).toBe('unload-from-snack-machine');
  });

  it('should keep the operation id, kind, head office, machine, money and attempts it is created with', () => {
    const move = aLoadMove(2, createdAt);

    expect(move.id).toBe(id);
    expect(move.kind).toBe(CashMoveKind.LoadToAtm);
    expect(move.headOfficeId).toBe(headOfficeId);
    expect(move.machineId).toBe(atmId);
    expect(move.money).toStrictEqual(new Money(1, 2, 3, 4, 5, 6));
    expect(move.attempts).toBe(2);
    expect(move.lastAttemptAt).toBe(createdAt);
  });

  describe('#attempted', () => {
    it('should count the attempt and remember when it was made', () => {
      const move = aLoadMove();
      const firstAttemptAt = new Date('2026-12-10T12:00:05.000Z');
      const secondAttemptAt = new Date('2026-12-10T12:01:00.000Z');

      move.attempted(firstAttemptAt);
      move.attempted(secondAttemptAt);

      expect(move.attempts).toBe(2);
      expect(move.lastAttemptAt).toBe(secondAttemptAt);
    });

    it('should change neither what the move moves nor where', () => {
      const move = aLoadMove();

      move.attempted(new Date('2026-12-10T12:00:05.000Z'));

      expect(move.id).toBe(id);
      expect(move.kind).toBe(CashMoveKind.LoadToAtm);
      expect(move.headOfficeId).toBe(headOfficeId);
      expect(move.machineId).toBe(atmId);
      expect(move.money).toStrictEqual(new Money(1, 2, 3, 4, 5, 6));
    });
  });

  it('should equal another move with the same operation id', () => {
    const later = aLoadMove(3, new Date('2026-12-10T12:05:00.000Z'));

    expect(aLoadMove().equals(later)).toBe(true);
    expect(
      aLoadMove().equals(
        new CashMove(Id.generate(), CashMoveKind.LoadToAtm, headOfficeId, atmId, Money.None, 0, createdAt),
      ),
    ).toBe(false);
  });
});
