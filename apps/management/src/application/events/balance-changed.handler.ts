import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { Logger } from '@nestjs/common';
import { BalanceChangedEvent } from '@vending-machines/events';
import { type DomainEventHandler, Inbox, OnDomainEvent } from '@vending-machines/events/application';
import { Id } from '@vending-machines/shared';
import Currency from 'currency.js';
import { HeadOfficeRepository } from '../../domain/head-office.repository';

export const HEAD_OFFICE_BALANCE = 'head-office-balance';

@OnDomainEvent(BalanceChangedEvent, HEAD_OFFICE_BALANCE)
export class BalanceChangedHandler implements DomainEventHandler<BalanceChangedEvent> {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext() and @Transactional()
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly inbox: Inbox,
    private readonly logger: Logger,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async handle(event: BalanceChangedEvent) {
    if (!(await this.inbox.tryRecord(HEAD_OFFICE_BALANCE, event.eventId))) {
      return;
    }

    const headOffice = await this.headOfficeRepository.findByAtmId(Id.from(event.aggregateId));

    if (!headOffice) {
      this.logger.warn(`Head office for ATM ${event.aggregateId} not found`);
      return;
    }

    headOffice.changeBalance(new Currency(event.payload.delta));
    await this.headOfficeRepository.save(headOffice);
  }
}
