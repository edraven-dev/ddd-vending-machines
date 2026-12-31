import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { MikroORM } from '@mikro-orm/postgresql';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { HeadOffice } from '../../../domain/head-office';
import HeadOfficeAtmEntity from '../../../infrastructure/persistence/head-office-atm.entity';
import HeadOfficeSnackMachineEntity from '../../../infrastructure/persistence/head-office-snack-machine.entity';
import HeadOfficeEntity from '../../../infrastructure/persistence/head-office.entity';
import { HeadOfficeMapper } from '../../../infrastructure/persistence/head-office.mapper';

describe('HeadOfficeMapper', () => {
  const orm = new MikroORM({
    dbName: 'unused',
    metadataProvider: ReflectMetadataProvider,
    entities: [HeadOfficeEntity, HeadOfficeAtmEntity, HeadOfficeSnackMachineEntity],
  });
  const em = orm.em.fork();
  const expiresAt = new Date('2026-11-14T12:00:00.000Z');
  const cash = {
    oneCentCount: 1,
    tenCentCount: 2,
    quarterCount: 3,
    oneDollarCount: 4,
    fiveDollarCount: 5,
    twentyDollarCount: 6,
  };

  describe('#toDomain', () => {
    const firstAtmId = Id.generate();
    const secondAtmId = Id.generate();
    const firstSnackMachineId = Id.generate();
    const secondSnackMachineId = Id.generate();
    const entity = em.create(HeadOfficeEntity, {
      id: Id.generate().value,
      atms: [
        { atmId: secondAtmId.value, number: 2 },
        { atmId: firstAtmId.value, number: 1 },
      ],
      snackMachines: [
        { snackMachineId: secondSnackMachineId.value, number: 2 },
        { snackMachineId: firstSnackMachineId.value, number: 1 },
      ],
      balance: 12.5,
      cash,
      expiresAt,
    });

    it('should map the atms and snack machines to their ids, in the order of their numbers', () => {
      const headOffice = HeadOfficeMapper.toDomain(entity);

      expect(headOffice.atmIds).toEqual([firstAtmId, secondAtmId]);
      expect(headOffice.snackMachineIds).toEqual([firstSnackMachineId, secondSnackMachineId]);
    });

    it('should restore the id, expiry, balance and cash', () => {
      const headOffice = HeadOfficeMapper.toDomain(entity);

      expect(headOffice.id).toEqual(Id.from(entity.id));
      expect(headOffice.expiresAt).toEqual(expiresAt);
      expect(headOffice.balance).toEqual(new Currency(12.5));
      expect(headOffice.cash).toEqual(new Money(1, 2, 3, 4, 5, 6));
    });

    it('should have no pending machines if none is being added', () => {
      const headOffice = HeadOfficeMapper.toDomain(entity);

      expect(headOffice.pendingAtmId).toBeNull();
      expect(headOffice.pendingSnackMachineId).toBeNull();
    });
  });

  describe('#toPersistence', () => {
    const firstAtmId = Id.generate();
    const secondAtmId = Id.generate();
    const firstSnackMachineId = Id.generate();
    const secondSnackMachineId = Id.generate();
    const headOffice = new HeadOffice(
      Id.generate(),
      [firstAtmId, secondAtmId],
      [firstSnackMachineId, secondSnackMachineId],
      expiresAt,
    );
    headOffice.balance = new Currency(12.5);
    headOffice.cash = new Money(1, 2, 3, 4, 5, 6);
    headOffice.pendingAtmId = Id.generate();
    headOffice.pendingSnackMachineId = Id.generate();

    it('should write the atms and snack machines as items keyed by their ids, numbered from 1', () => {
      const data = HeadOfficeMapper.toPersistence(headOffice);

      expect(data.atms).toEqual([
        { atmId: firstAtmId.value, number: 1 },
        { atmId: secondAtmId.value, number: 2 },
      ]);
      expect(data.snackMachines).toEqual([
        { snackMachineId: firstSnackMachineId.value, number: 1 },
        { snackMachineId: secondSnackMachineId.value, number: 2 },
      ]);
    });

    it('should write the id, expiry, balance and cash', () => {
      const data = HeadOfficeMapper.toPersistence(headOffice);

      expect(data).toMatchObject({ id: headOffice.id.value, expiresAt, balance: 12.5, cash });
    });

    it('should clear the pending machines once they are added', () => {
      const data = HeadOfficeMapper.toPersistence(new HeadOffice(Id.generate(), [], [], expiresAt));

      expect(data).toMatchObject({ pendingAtmId: null, pendingSnackMachineId: null });
    });

    it('should round-trip through HeadOfficeEntity', () => {
      const restored = HeadOfficeMapper.toDomain(
        em.create(HeadOfficeEntity, HeadOfficeMapper.toPersistence(headOffice)),
      );

      expect(restored.id).toEqual(headOffice.id);
      expect(restored.atmIds).toEqual(headOffice.atmIds);
      expect(restored.snackMachineIds).toEqual(headOffice.snackMachineIds);
      expect(restored.expiresAt).toEqual(headOffice.expiresAt);
      expect(restored.balance).toEqual(headOffice.balance);
      expect(restored.cash).toEqual(headOffice.cash);
      expect(restored.pendingAtmId).toEqual(headOffice.pendingAtmId);
      expect(restored.pendingSnackMachineId).toEqual(headOffice.pendingSnackMachineId);
    });
  });
});
