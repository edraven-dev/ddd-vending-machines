import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { AddAtmCommand } from '../../../application/commands/add-atm.command';
import { AddAtmHandler } from '../../../application/commands/add-atm.handler';
import { AtmGateway } from '../../../application/ports/atm.gateway';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('AddAtmHandler', () => {
  const listedAtmId = Id.generate();
  let headOffice: HeadOffice;
  const repository = {
    findOne: vi.fn<HeadOfficeRepository['findOne']>(async () => headOffice),
    save: vi.fn<HeadOfficeRepository['save']>(),
  };
  const atmGateway = { create: vi.fn<AtmGateway['create']>(async () => undefined) };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: AddAtmHandler;

  const addAtm = () => handler.execute(new AddAtmCommand(headOffice.id));

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AddAtmHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: AtmGateway, useValue: atmGateway },
      ],
    }).compile();

    handler = module.get<AddAtmHandler>(AddAtmHandler);
  });

  beforeEach(() => {
    headOffice = new HeadOffice(Id.generate(), [listedAtmId], [Id.generate()], new Date(Date.now() + 3_600_000));
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('#execute', () => {
    it('should create an ATM with the next number, list it and return its id and number', async () => {
      const { id, number } = await addAtm();

      expect(number).toBe(2);
      expect(atmGateway.create.mock.calls).toStrictEqual([[id, 2]]);
      expect(headOffice.atmIds).toStrictEqual([listedAtmId, id]);
    });

    it('should save the id before it creates the ATM outside of a transaction, then list the ATM in a second one', async () => {
      const steps: object[] = [];
      const record = (step: string) =>
        steps.push({ step, inTransaction, atms: headOffice.atmIds.length, pending: headOffice.pendingAtmId !== null });
      repository.save.mockImplementation(() => {
        record('save');
      });
      atmGateway.create.mockImplementationOnce(async () => {
        record('create');
      });

      await addAtm();

      expect(transactional).toHaveBeenCalledTimes(2);
      expect(repository.findOne.mock.calls).toStrictEqual([
        [headOffice.id, { lock: true }],
        [headOffice.id, { lock: true }],
      ]);
      expect(steps).toStrictEqual([
        { step: 'save', inTransaction: true, atms: 1, pending: true },
        { step: 'create', inTransaction: false, atms: 1, pending: true },
        { step: 'save', inTransaction: true, atms: 2, pending: false },
      ]);
    });

    it('should rethrow a failed create and go on with the same id and number in the next command', async () => {
      const error = new ServiceUnavailableException();
      atmGateway.create.mockRejectedValueOnce(error);

      await expect(addAtm()).rejects.toBe(error);
      expect(headOffice.atmIds).toStrictEqual([listedAtmId]);
      await addAtm();

      const [firstTry, secondTry] = atmGateway.create.mock.calls;
      expect(secondTry).toStrictEqual(firstTry);
      expect(headOffice.atmIds).toStrictEqual([listedAtmId, firstTry[0]]);
    });

    it('should create and save nothing if the head office refuses the ATM', async () => {
      headOffice.expire();

      await expect(addAtm()).rejects.toThrow(new InvalidOperationException('The head office has expired'));

      expect(repository.save).not.toHaveBeenCalled();
      expect(atmGateway.create).not.toHaveBeenCalled();
    });

    it('should throw EntityNotFoundException and create nothing if HeadOffice not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(addAtm()).rejects.toThrow(
        new EntityNotFoundException(`Head office with id ${headOffice.id.value} not found`),
      );

      expect(atmGateway.create).not.toHaveBeenCalled();
    });
  });
});
