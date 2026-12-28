import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { AggregateType, BalanceChangedEvent } from '@vending-machines/events';
import { Inbox } from '@vending-machines/events/application';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { randomUUIDv7 } from 'node:crypto';
import { DatabaseModule } from '../../app/database/database.module';
import { BalanceChangedHandler } from '../../app/management/balance-changed.handler';
import { HeadOffice } from '../../app/management/head-office';
import { HeadOfficeRepository } from '../../app/management/head-office.repository.interface';
import { managementEnv } from '../../config/management.env';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('BalanceChangedHandler against PostgreSQL', () => {
  const atmId = Id.generate();
  let module: TestingModule;
  let orm: MikroORM;
  let handler: BalanceChangedHandler;
  let repository: HeadOfficeRepository;
  let headOfficeId: Id;

  const inContext = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const balanceOfHeadOffice = async (): Promise<number> => {
    const headOffice = await inContext(async () => repository.findOne(headOfficeId));
    assert(headOffice, 'the head office should exist');
    return headOffice.balance.value;
  };

  const aBalanceChange = (delta: string) =>
    new BalanceChangedEvent({ aggregateId: atmId, aggregateType: AggregateType.Atm, payload: { delta } });

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
      providers: [BalanceChangedHandler],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    handler = module.get(BalanceChangedHandler);
    repository = module.get(HeadOfficeRepository);
  });

  beforeEach(async () => {
    await orm.schema.clear();
    headOfficeId = Id.generate();
    await inContext(async () =>
      repository.save(new HeadOffice(headOfficeId, [atmId], [Id.generate()], new Date(Date.now() + 3_600_000))),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should apply every balance change when the changes for one head office arrive at the same time', async () => {
    const findByAtmId = repository.findByAtmId.bind(repository);
    vi.spyOn(repository, 'findByAtmId').mockImplementation(async (id) => {
      const headOffice = await findByAtmId(id);
      await sleep(50);
      return headOffice;
    });

    await Promise.all(Array.from({ length: 10 }, () => handler.handle(aBalanceChange('0.01'))));

    await expect(balanceOfHeadOffice()).resolves.toBe(0.1);
  });

  it('should apply an event that is delivered several times at the same time only once', async () => {
    const event = aBalanceChange('0.05');

    await Promise.all(Array.from({ length: 5 }, () => handler.handle(event)));

    await expect(balanceOfHeadOffice()).resolves.toBe(0.05);
  });

  it('should roll back a change that failed, so that its redelivery and the next change still apply', async () => {
    const failing = aBalanceChange('0.05');
    vi.spyOn(repository, 'save').mockRejectedValueOnce(new Error('disk full'));

    await expect(handler.handle(failing)).rejects.toThrow('disk full');
    await handler.handle(failing);
    await handler.handle(aBalanceChange('0.01'));

    await expect(balanceOfHeadOffice()).resolves.toBe(0.06);
  });

  it('should refuse to lock a head office outside a transaction', async () => {
    await expect(inContext(async () => repository.findByAtmId(atmId))).rejects.toThrow(
      'An open transaction is required for this operation',
    );
  });

  it('should record an event once per consumer in the inbox', async () => {
    const inbox = module.get<Inbox>(Inbox);
    const eventId = randomUUIDv7();

    await inContext(async () => {
      await expect(inbox.tryRecord('head-office-balance', eventId)).resolves.toBe(true);
      await expect(inbox.tryRecord('head-office-balance', eventId)).resolves.toBe(false);
      await expect(inbox.tryRecord('another-consumer', eventId)).resolves.toBe(true);
    });
  });
});
