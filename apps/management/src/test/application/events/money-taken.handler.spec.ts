import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, MoneyTakenEvent } from '@vending-machines/events';
import { Inbox, subscriptionOf } from '@vending-machines/events/application';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import Currency from 'currency.js';
import { HEAD_OFFICE_BALANCE, MoneyTakenHandler } from '../../../application/events/money-taken.handler';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('MoneyTakenHandler', () => {
  const headOffice = new HeadOffice(Id.generate(), [Id.generate()], [Id.generate()], new Date());
  const repository = {
    findByAtmId: vi.fn<HeadOfficeRepository['findByAtmId']>(async () => headOffice),
    save: vi.fn<HeadOfficeRepository['save']>(),
  };
  const inbox = { tryRecord: vi.fn<Inbox['tryRecord']>(async () => true) };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: MoneyTakenHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        MoneyTakenHandler,
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: Inbox, useValue: inbox },
        { provide: UnitOfWork, useValue: { run: transactional } },
      ],
    }).compile();

    handler = module.get<MoneyTakenHandler>(MoneyTakenHandler);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('should subscribe to MoneyTakenEvent under the name that keys its inbox records', () => {
    expect(HEAD_OFFICE_BALANCE).toBe('head-office-balance');
    expect(subscriptionOf(MoneyTakenHandler)).toStrictEqual({
      events: [MoneyTakenEvent],
      subscription: HEAD_OFFICE_BALANCE,
    });
  });

  describe('#execute', () => {
    it('should record the event under its event type, then load and save the head office, all in one transaction', async () => {
      const calls: { call: string; inTransaction: boolean }[] = [];
      inbox.tryRecord.mockImplementationOnce(async () => {
        calls.push({ call: 'tryRecord', inTransaction });
        return true;
      });
      repository.findByAtmId.mockImplementationOnce(async () => {
        calls.push({ call: 'findByAtmId', inTransaction });
        return headOffice;
      });
      repository.save.mockImplementationOnce(async () => {
        calls.push({ call: 'save', inTransaction });
      });
      const event = new MoneyTakenEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: [0, 0, 0, 1, 0, 5], fee: '1.01' },
      });

      await handler.handle(event);

      expect(transactional).toHaveBeenCalledOnce();
      expect(inbox.tryRecord).toHaveBeenCalledWith('head-office-balance', event.eventId);
      expect(calls).toEqual([
        { call: 'tryRecord', inTransaction: true },
        { call: 'findByAtmId', inTransaction: true },
        { call: 'save', inTransaction: true },
      ]);
    });

    it('should skip an event that was already processed', async () => {
      inbox.tryRecord.mockResolvedValueOnce(false);
      const event = new MoneyTakenEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: [0, 0, 0, 1, 0, 5], fee: '1.01' },
      });

      await handler.handle(event);

      expect(repository.findByAtmId).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should call headOfficeRepository.findByAtmId with the parsed ATM id', async () => {
      const event = new MoneyTakenEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: [0, 0, 0, 1, 0, 5], fee: '1.01' },
      });

      await handler.handle(event);

      expect(repository.findByAtmId).toHaveBeenCalledWith(Id.from(event.aggregateId));
    });

    it('should warn and skip the save if no head office has the ATM', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const changeBalance = vi.spyOn(headOffice, 'changeBalance');
      repository.findByAtmId.mockResolvedValueOnce(null);
      const event = new MoneyTakenEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: [0, 0, 0, 1, 0, 5], fee: '1.01' },
      });

      await handler.handle(event);

      expect(warn).toHaveBeenCalledWith(`Head office for ATM ${event.aggregateId} not found`, 'MoneyTakenHandler');
      expect(changeBalance).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should call headOffice.changeBalance with correct value', async () => {
      const changeBalance = vi.spyOn(headOffice, 'changeBalance');
      const event = new MoneyTakenEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: [0, 0, 0, 1, 0, 5], fee: '1.01' },
      });

      await handler.handle(event);

      expect(changeBalance).toHaveBeenCalledWith(new Currency(event.payload.fee));
    });

    it('should call headOfficeRepository.save', async () => {
      const event = new MoneyTakenEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { takenMoney: [0, 0, 0, 1, 0, 5], fee: '1.01' },
      });

      await handler.handle(event);

      expect(repository.save).toHaveBeenCalled();
    });
  });
});
