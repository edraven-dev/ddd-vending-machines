import { AggregateType, HeadOfficeCreatedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { HeadOffice } from './head-office';

const LIFETIME_IN_MS = 24 * 60 * 60 * 1000;

export class HeadOfficeFactory {
  create(atmId: Id, snackMachineId: Id): HeadOffice {
    const expiresAt = new Date(Date.now() + LIFETIME_IN_MS);
    const headOffice = new HeadOffice(Id.generate(), [], [], expiresAt);
    headOffice.apply(
      new HeadOfficeCreatedEvent({
        aggregateId: headOffice.id,
        aggregateType: AggregateType.HeadOffice,
        payload: {},
      }),
    );
    headOffice.addAtm(atmId);
    headOffice.addSnackMachine(snackMachineId);
    return headOffice;
  }
}
