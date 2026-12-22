import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { MikroORM } from '@mikro-orm/postgresql';
import { Id, Money } from '@vending-machines/shared';
import CashMoveEntity from '../../../../app/database/management/cash-move.entity';
import { CashMoveMapper } from '../../../../app/database/management/cash-move.mapper';
import HeadOfficeAtmEntity from '../../../../app/database/management/head-office-atm.entity';
import HeadOfficeSnackMachineEntity from '../../../../app/database/management/head-office-snack-machine.entity';
import HeadOfficeEntity from '../../../../app/database/management/head-office.entity';
import { CashMove, CashMoveKind } from '../../../../app/management/cash-move';

describe('CashMoveMapper', () => {
  const orm = new MikroORM({
    dbName: 'unused',
    metadataProvider: ReflectMetadataProvider,
    entities: [CashMoveEntity, HeadOfficeEntity, HeadOfficeAtmEntity, HeadOfficeSnackMachineEntity],
  });
  const em = orm.em.fork();
  const lastAttemptAt = new Date('2026-12-10T12:00:00.000Z');
  const money = {
    oneCentCount: 1,
    tenCentCount: 2,
    quarterCount: 3,
    oneDollarCount: 4,
    fiveDollarCount: 5,
    twentyDollarCount: 6,
  };

  describe('#toDomain', () => {
    it.each([CashMoveKind.LoadToAtm, CashMoveKind.UnloadFromSnackMachine])(
      'should restore a %s move with its operation id, head office, machine, money and attempts',
      (kind) => {
        const id = Id.generate();
        const headOfficeId = Id.generate();
        const machineId = Id.generate();
        const entity = em.create(CashMoveEntity, {
          id: id.value,
          kind,
          headOffice: headOfficeId.value,
          machineId: machineId.value,
          money,
          attempts: 3,
          lastAttemptAt,
        });

        const move = CashMoveMapper.toDomain(entity);

        expect(move).toBeInstanceOf(CashMove);
        expect(move.id).toStrictEqual(id);
        expect(move.kind).toBe(kind);
        expect(move.headOfficeId).toStrictEqual(headOfficeId);
        expect(move.machineId).toStrictEqual(machineId);
        expect(move.money).toStrictEqual(new Money(1, 2, 3, 4, 5, 6));
        expect(move.attempts).toBe(3);
        expect(move.lastAttemptAt).toStrictEqual(lastAttemptAt);
      },
    );
  });

  describe('#toPersistence', () => {
    const move = new CashMove(
      Id.generate(),
      CashMoveKind.UnloadFromSnackMachine,
      Id.generate(),
      Id.generate(),
      new Money(1, 2, 3, 4, 5, 6),
      2,
      lastAttemptAt,
    );

    it('should write the operation id, kind, head office id, machine id, money and attempts', () => {
      expect(CashMoveMapper.toPersistence(move)).toStrictEqual({
        id: move.id.value,
        kind: 'unload-from-snack-machine',
        headOffice: move.headOfficeId.value,
        machineId: move.machineId.value,
        money,
        attempts: 2,
        lastAttemptAt,
      });
    });

    it('should round-trip through CashMoveEntity', () => {
      const restored = CashMoveMapper.toDomain(em.create(CashMoveEntity, CashMoveMapper.toPersistence(move)));

      expect(restored.id).toStrictEqual(move.id);
      expect(restored.kind).toBe(move.kind);
      expect(restored.headOfficeId).toStrictEqual(move.headOfficeId);
      expect(restored.machineId).toStrictEqual(move.machineId);
      expect(restored.money).toStrictEqual(move.money);
      expect(restored.attempts).toBe(move.attempts);
      expect(restored.lastAttemptAt).toStrictEqual(move.lastAttemptAt);
    });
  });
});
