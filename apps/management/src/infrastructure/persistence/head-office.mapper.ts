import { RequiredEntityData } from '@mikro-orm/core';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { HeadOffice } from '../../domain/head-office';
import HeadOfficeEntity from './head-office.entity';

// UUID v7 sorts by creation time
const toSortedIds = (ids: string[]): Id[] => ids.toSorted().map((id) => Id.from(id));

export class HeadOfficeMapper {
  // oxlint-disable-next-line no-empty-function
  private constructor() {}

  static toDomain(entity: HeadOfficeEntity): HeadOffice {
    const headOffice = new HeadOffice(
      Id.from(entity.id),
      toSortedIds(entity.atms.map((atm) => atm.atmId)),
      toSortedIds(entity.snackMachines.map((snackMachine) => snackMachine.snackMachineId)),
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
    headOffice.pendingAtmOperationId = entity.pendingAtmOperationId ? Id.from(entity.pendingAtmOperationId) : null;
    headOffice.pendingSnackMachineOperationId = entity.pendingSnackMachineOperationId
      ? Id.from(entity.pendingSnackMachineOperationId)
      : null;
    return headOffice;
  }

  static toPersistence(headOffice: HeadOffice): RequiredEntityData<HeadOfficeEntity> {
    return {
      id: headOffice.id.value,
      atms: headOffice.atmIds.map((atmId) => ({ atmId: atmId.value })),
      snackMachines: headOffice.snackMachineIds.map((snackMachineId) => ({ snackMachineId: snackMachineId.value })),
      expiresAt: headOffice.expiresAt,
      pendingAtmOperationId: headOffice.pendingAtmOperationId?.value ?? null,
      pendingSnackMachineOperationId: headOffice.pendingSnackMachineOperationId?.value ?? null,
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
