import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { AddSnackMachineCommand } from '../../../application/commands/add-snack-machine.command';
import { AddSnackMachineHandler } from '../../../application/commands/add-snack-machine.handler';
import { SnackMachineGateway } from '../../../application/ports/snack-machine.gateway';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('AddSnackMachineHandler', () => {
  const listedSnackMachineId = Id.generate();
  let headOffice: HeadOffice;
  const repository = {
    findOne: vi.fn<HeadOfficeRepository['findOne']>(async () => headOffice),
    save: vi.fn<HeadOfficeRepository['save']>(),
  };
  const snackMachineGateway = { create: vi.fn<SnackMachineGateway['create']>(async () => undefined) };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: AddSnackMachineHandler;

  const addSnackMachine = () => handler.execute(new AddSnackMachineCommand(headOffice.id));

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AddSnackMachineHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
      ],
    }).compile();

    handler = module.get<AddSnackMachineHandler>(AddSnackMachineHandler);
  });

  beforeEach(() => {
    headOffice = new HeadOffice(
      Id.generate(),
      [Id.generate()],
      [listedSnackMachineId],
      new Date(Date.now() + 3_600_000),
    );
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('#execute', () => {
    it('should create a snack machine with the next number, list it and return its id and number', async () => {
      const { id, number } = await addSnackMachine();

      expect(number).toBe(2);
      expect(snackMachineGateway.create.mock.calls).toStrictEqual([[id, 2]]);
      expect(headOffice.snackMachineIds).toStrictEqual([listedSnackMachineId, id]);
    });

    it('should save the id before it creates the snack machine outside of a transaction, then list it in a second one', async () => {
      const steps: object[] = [];
      const record = (step: string) =>
        steps.push({
          step,
          inTransaction,
          snackMachines: headOffice.snackMachineIds.length,
          pending: headOffice.pendingSnackMachineId !== null,
        });
      repository.save.mockImplementation(() => {
        record('save');
      });
      snackMachineGateway.create.mockImplementationOnce(async () => {
        record('create');
      });

      await addSnackMachine();

      expect(transactional).toHaveBeenCalledTimes(2);
      expect(repository.findOne.mock.calls).toStrictEqual([
        [headOffice.id, { lock: true }],
        [headOffice.id, { lock: true }],
      ]);
      expect(steps).toStrictEqual([
        { step: 'save', inTransaction: true, snackMachines: 1, pending: true },
        { step: 'create', inTransaction: false, snackMachines: 1, pending: true },
        { step: 'save', inTransaction: true, snackMachines: 2, pending: false },
      ]);
    });

    it('should rethrow a failed create and go on with the same id and number in the next command', async () => {
      const error = new ServiceUnavailableException();
      snackMachineGateway.create.mockRejectedValueOnce(error);

      await expect(addSnackMachine()).rejects.toBe(error);
      expect(headOffice.snackMachineIds).toStrictEqual([listedSnackMachineId]);
      await addSnackMachine();

      const [firstTry, secondTry] = snackMachineGateway.create.mock.calls;
      expect(secondTry).toStrictEqual(firstTry);
      expect(headOffice.snackMachineIds).toStrictEqual([listedSnackMachineId, firstTry[0]]);
    });

    it('should create and save nothing if the head office refuses the snack machine', async () => {
      headOffice.expire();

      await expect(addSnackMachine()).rejects.toThrow(new InvalidOperationException('The head office has expired'));

      expect(repository.save).not.toHaveBeenCalled();
      expect(snackMachineGateway.create).not.toHaveBeenCalled();
    });

    it('should throw EntityNotFoundException and create nothing if HeadOffice not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(addSnackMachine()).rejects.toThrow(
        new EntityNotFoundException(`Head office with id ${headOffice.id.value} not found`),
      );

      expect(snackMachineGateway.create).not.toHaveBeenCalled();
    });
  });
});
