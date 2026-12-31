import { Logger } from '@nestjs/common';
import { MoneyTakenEvent } from '@vending-machines/events';
import { type DomainEventHandler, Inbox, OnDomainEvent } from '@vending-machines/events/application';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import Currency from 'currency.js';
import { HeadOfficeRepository } from '../../domain/head-office.repository';

export const HEAD_OFFICE_BALANCE = 'head-office-balance';

@OnDomainEvent(MoneyTakenEvent, HEAD_OFFICE_BALANCE)
export class MoneyTakenHandler implements DomainEventHandler<MoneyTakenEvent> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly inbox: Inbox,
    private readonly logger: Logger,
  ) {}

  handle(event: MoneyTakenEvent) {
    return this.unitOfWork.run(async () => {
      if (!(await this.inbox.tryRecord(HEAD_OFFICE_BALANCE, event.eventId))) {
        return;
      }

      const headOffice = await this.headOfficeRepository.findByAtmId(Id.from(event.aggregateId));

      if (!headOffice) {
        this.logger.warn(`Head office for ATM ${event.aggregateId} not found`);
        return;
      }

      headOffice.changeBalance(new Currency(event.payload.fee));
      await this.headOfficeRepository.save(headOffice);
    });
  }
}
