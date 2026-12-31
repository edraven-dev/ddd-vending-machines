import { RequiredEntityData } from '@mikro-orm/core';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { HeadOffice } from '../../domain/head-office';
import HeadOfficeEntity from './head-office.entity';

const byNumber = (a: { number: number }, b: { number: number }): number => a.number - b.number;

export class HeadOfficeMapper {
  // oxlint-disable-next-line no-empty-function
  private constructor() {}

  static toDomain(entity: HeadOfficeEntity): HeadOffice {
    const headOffice = new HeadOffice(
      Id.from(entity.id),
      entity.atms
        .getItems()
        .toSorted(byNumber)
        .map((atm) => Id.from(atm.atmId)),
      entity.snackMachines
        .getItems()
        .toSorted(byNumber)
        .map((snackMachine) => Id.from(snackMachine.snackMachineId)),
      entity.expiresAt,
    );
    headOffice.balance = new Currency(entity.balance);
    headOffice.cash = new Money(
      entity.cash.oneCentCount,
      entity.cash.tenCentCount,
      entity.cash.quarterCount,
      entity.cash.oneDollarCount,
      entity.cash.fiveDollarCount,
      entity.cash.twentyDollarCount,
    );
    headOffice.pendingAtmId = entity.pendingAtmId ? Id.from(entity.pendingAtmId) : null;
    headOffice.pendingSnackMachineId = entity.pendingSnackMachineId ? Id.from(entity.pendingSnackMachineId) : null;
    return headOffice;
  }

  static toPersistence(headOffice: HeadOffice): RequiredEntityData<HeadOfficeEntity> {
    return {
      id: headOffice.id.value,
      atms: headOffice.atmIds.map((atmId, index) => ({ atmId: atmId.value, number: index + 1 })),
      snackMachines: headOffice.snackMachineIds.map((snackMachineId, index) => ({
        snackMachineId: snackMachineId.value,
        number: index + 1,
      })),
      expiresAt: headOffice.expiresAt,
      pendingAtmId: headOffice.pendingAtmId?.value ?? null,
      pendingSnackMachineId: headOffice.pendingSnackMachineId?.value ?? null,
      balance: headOffice.balance.value,
      cash: {
        oneCentCount: headOffice.cash.oneCentCount,
        tenCentCount: headOffice.cash.tenCentCount,
        quarterCount: headOffice.cash.quarterCount,
        oneDollarCount: headOffice.cash.oneDollarCount,
        fiveDollarCount: headOffice.cash.fiveDollarCount,
        twentyDollarCount: headOffice.cash.twentyDollarCount,
      },
    };
  }
}
