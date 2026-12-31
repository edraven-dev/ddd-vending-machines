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
  const headOfficeId = Id.generate();
  const command = new AddAtmCommand(headOfficeId);
  const newAtmId = Id.generate();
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
  const atmGateway = {
    create: vi.fn<AtmGateway['create']>(async () => {
      calledInTransaction.push(inTransaction);
      return newAtmId;
    }),
    delete: vi.fn<AtmGateway['delete']>(async () => {
      calledInTransaction.push(inTransaction);
    }),
  };
  let handler: AddAtmHandler;

  const aHeadOfficeWith = (atms: number) =>
    new HeadOffice(
      headOfficeId,
      Array.from({ length: atms }, () => Id.generate()),
      [Id.generate()],
      new Date(Date.now() + 60_000),
    );

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AddAtmHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: AtmGateway, useValue: atmGateway },
      ],
    }).compile();

    handler = module.get(AddAtmHandler);
  });

  beforeEach(() => {
    headOffice = aHeadOfficeWith(9);
  });

  afterEach(() => {
    calledInTransaction.length = 0;
    vi.clearAllMocks();
  });

  describe('#execute', () => {
    it('should create an ATM, add its id to the locked head office and return it', async () => {
      const { atmIds } = headOffice;

      await expect(handler.execute(command)).resolves.toBe(newAtmId);

      expect(repository.findOne.mock.lastCall).toStrictEqual([headOfficeId, { lock: true }]);
      expect(repository.save.mock.calls).toStrictEqual([[headOffice]]);
      expect(headOffice.atmIds).toEqual([...atmIds, newAtmId]);
      expect(calledInTransaction).toEqual([false]);
      expect(atmGateway.delete).not.toHaveBeenCalled();
    });

    it('should create no ATM for a head office that is full', async () => {
      headOffice = aHeadOfficeWith(10);

      await expect(handler.execute(command)).rejects.toThrow(InvalidOperationException);

      expect(atmGateway.create).not.toHaveBeenCalled();
    });

    it('should create no ATM for a head office that does not exist', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(handler.execute(command)).rejects.toThrow(
        new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`),
      );

      expect(atmGateway.create).not.toHaveBeenCalled();
    });

    it('should leave the head office as it is and rethrow if the ATM is not created', async () => {
      const error = new ServiceUnavailableException();
      atmGateway.create.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);

      expect(repository.save).not.toHaveBeenCalled();
    });

    it.each([
      { change: 'filled up', found: aHeadOfficeWith(10), Refusal: InvalidOperationException },
      { change: 'deleted', found: null, Refusal: EntityNotFoundException },
    ])('should delete the new ATM again if the head office was $change meanwhile', async ({ found, Refusal }) => {
      repository.findOne.mockResolvedValueOnce(headOffice).mockResolvedValueOnce(found);

      await expect(handler.execute(command)).rejects.toThrow(Refusal);

      expect(atmGateway.delete.mock.calls).toStrictEqual([[newAtmId]]);
      expect(calledInTransaction).toEqual([false, false]);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should rethrow the refusal even if the new ATM cannot be deleted', async () => {
      repository.findOne.mockResolvedValueOnce(headOffice).mockResolvedValueOnce(null);
      atmGateway.delete.mockRejectedValueOnce(new ServiceUnavailableException());

      await expect(handler.execute(command)).rejects.toThrow(EntityNotFoundException);
    });

    it('should keep the new ATM after any other error, because the head office may list it', async () => {
      const error = new Error('connection lost');
      repository.save.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);

      expect(atmGateway.delete).not.toHaveBeenCalled();
    });
  });
});
