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
  const headOfficeId = Id.generate();
  const command = new AddSnackMachineCommand(headOfficeId);
  const newSnackMachineId = Id.generate();
  let inTransaction = false;
  const transactional = async (callback: () => Promise<unknown>) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  };
  let headOffice: HeadOffice;
  const repository = {
    findOne: vi.fn<HeadOfficeRepository['findOne']>(async () => headOffice),
    save: vi.fn<HeadOfficeRepository['save']>(),
  };
  const calledInTransaction: boolean[] = [];
  const snackMachineGateway = {
    create: vi.fn<SnackMachineGateway['create']>(async () => {
      calledInTransaction.push(inTransaction);
      return newSnackMachineId;
    }),
    delete: vi.fn<SnackMachineGateway['delete']>(async () => {
      calledInTransaction.push(inTransaction);
    }),
  };
  let handler: AddSnackMachineHandler;

  const aHeadOfficeWith = (snackMachines: number) =>
    new HeadOffice(
      headOfficeId,
      [Id.generate()],
      Array.from({ length: snackMachines }, () => Id.generate()),
      new Date(Date.now() + 60_000),
    );

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AddSnackMachineHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
      ],
    }).compile();

    handler = module.get(AddSnackMachineHandler);
  });

  beforeEach(() => {
    headOffice = aHeadOfficeWith(9);
  });

  afterEach(() => {
    calledInTransaction.length = 0;
    vi.clearAllMocks();
  });

  describe('#execute', () => {
    it('should create a snack machine, add its id to the locked head office and return it', async () => {
      const { snackMachineIds } = headOffice;

      await expect(handler.execute(command)).resolves.toBe(newSnackMachineId);

      expect(repository.findOne.mock.lastCall).toStrictEqual([headOfficeId, { lock: true }]);
      expect(repository.save.mock.calls).toStrictEqual([[headOffice]]);
      expect(headOffice.snackMachineIds).toEqual([...snackMachineIds, newSnackMachineId]);
      expect(calledInTransaction).toEqual([false]);
      expect(snackMachineGateway.delete).not.toHaveBeenCalled();
    });

    it('should create no snack machine for a head office that is full', async () => {
      headOffice = aHeadOfficeWith(10);

      await expect(handler.execute(command)).rejects.toThrow(InvalidOperationException);

      expect(snackMachineGateway.create).not.toHaveBeenCalled();
    });

    it('should create no snack machine for a head office that does not exist', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(handler.execute(command)).rejects.toThrow(
        new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`),
      );

      expect(snackMachineGateway.create).not.toHaveBeenCalled();
    });

    it('should leave the head office as it is and rethrow if the snack machine is not created', async () => {
      const error = new ServiceUnavailableException();
      snackMachineGateway.create.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);

      expect(repository.save).not.toHaveBeenCalled();
    });

    it.each([
      { change: 'filled up', found: aHeadOfficeWith(10), Refusal: InvalidOperationException },
      { change: 'deleted', found: null, Refusal: EntityNotFoundException },
    ])(
      'should delete the new snack machine again if the head office was $change meanwhile',
      async ({ found, Refusal }) => {
        repository.findOne.mockResolvedValueOnce(headOffice).mockResolvedValueOnce(found);

        await expect(handler.execute(command)).rejects.toThrow(Refusal);

        expect(snackMachineGateway.delete.mock.calls).toStrictEqual([[newSnackMachineId]]);
        expect(calledInTransaction).toEqual([false, false]);
        expect(repository.save).not.toHaveBeenCalled();
      },
    );

    it('should rethrow the refusal even if the new snack machine cannot be deleted', async () => {
      repository.findOne.mockResolvedValueOnce(headOffice).mockResolvedValueOnce(null);
      snackMachineGateway.delete.mockRejectedValueOnce(new ServiceUnavailableException());

      await expect(handler.execute(command)).rejects.toThrow(EntityNotFoundException);
    });

    it('should keep the new snack machine after any other error, because the head office may list it', async () => {
      const error = new Error('connection lost');
      repository.save.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);

      expect(snackMachineGateway.delete).not.toHaveBeenCalled();
    });
  });
});
