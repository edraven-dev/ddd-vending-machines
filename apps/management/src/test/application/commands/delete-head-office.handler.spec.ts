import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { HeadOfficeDeletedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { DeleteHeadOfficeCommand } from '../../../application/commands/delete-head-office.command';
import { DeleteHeadOfficeHandler } from '../../../application/commands/delete-head-office.handler';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';
import { AtmProtoServiceClient } from '../../../infrastructure/grpc/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from '../../../infrastructure/grpc/snack-machine-proto-service.client';

describe('DeleteHeadOfficeHandler', () => {
  const [firstAtmId, secondAtmId] = [Id.generate(), Id.generate()];
  const [firstSnackMachineId, secondSnackMachineId] = [Id.generate(), Id.generate()];
  let headOffice: HeadOffice;
  const repository = {
    findOne: vi.fn<HeadOfficeRepository['findOne']>(async () => headOffice),
    delete: vi.fn<HeadOfficeRepository['delete']>(),
  };
  const atmClient = { deleteAtm: vi.fn<AtmProtoServiceClient['deleteAtm']>(async () => undefined) };
  const snackMachineClient = {
    deleteSnackMachine: vi.fn<SnackMachineProtoServiceClient['deleteSnackMachine']>(async () => undefined),
  };
  const failingFor = (failingId: Id, error: Error) => async (id: string) => {
    if (id === failingId.value) {
      throw error;
    }
  };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: DeleteHeadOfficeHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeleteHeadOfficeHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: AtmProtoServiceClient, useValue: atmClient },
        { provide: SnackMachineProtoServiceClient, useValue: snackMachineClient },
      ],
    }).compile();

    handler = module.get<DeleteHeadOfficeHandler>(DeleteHeadOfficeHandler);
  });

  beforeEach(() => {
    headOffice = new HeadOffice(
      Id.generate(),
      [firstAtmId, secondAtmId],
      [firstSnackMachineId, secondSnackMachineId],
      new Date(),
    );
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  describe('#execute', () => {
    it('should call headOfficeRepository.findOne with proper id', async () => {
      await handler.execute(new DeleteHeadOfficeCommand(headOffice.id));

      expect(repository.findOne).toHaveBeenCalledWith(headOffice.id);
    });

    it('should throw EntityNotFoundException and delete nothing if HeadOffice not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(handler.execute(new DeleteHeadOfficeCommand(headOffice.id))).rejects.toThrow(
        EntityNotFoundException,
      );
      expect(atmClient.deleteAtm).not.toHaveBeenCalled();
      expect(snackMachineClient.deleteSnackMachine).not.toHaveBeenCalled();
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it('should delete every ATM and every snack machine, then delete the head office holding its HeadOfficeDeletedEvent', async () => {
      let eventsWhenDeleted: object[] = [];
      repository.delete.mockImplementationOnce((deleted) => {
        eventsWhenDeleted = [...deleted.getUncommittedEvents()];
      });

      await handler.execute(new DeleteHeadOfficeCommand(headOffice.id));

      expect(atmClient.deleteAtm.mock.calls).toStrictEqual([[firstAtmId.value], [secondAtmId.value]]);
      expect(snackMachineClient.deleteSnackMachine.mock.calls).toStrictEqual([
        [firstSnackMachineId.value],
        [secondSnackMachineId.value],
      ]);
      expect(repository.delete.mock.calls).toStrictEqual([[headOffice]]);
      expect(eventsWhenDeleted).toStrictEqual([expect.any(HeadOfficeDeletedEvent)]);
      expect(eventsWhenDeleted).toMatchObject([{ aggregateId: headOffice.id.value }]);
    });

    it('should delete the head office only once every machine delete has finished', async () => {
      let finishAtmDelete: () => void = () => undefined;
      atmClient.deleteAtm.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishAtmDelete = resolve;
        }),
      );

      const execution = handler.execute(new DeleteHeadOfficeCommand(headOffice.id));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(repository.delete).not.toHaveBeenCalled();
      expect(headOffice.getUncommittedEvents()).toStrictEqual([]);
      finishAtmDelete();
      await execution;
      expect(repository.delete).toHaveBeenCalledOnce();
    });

    it('should delete the machines outside of the transactions that find and delete the head office', async () => {
      const calls: { call: string; inTransaction: boolean }[] = [];
      repository.findOne.mockImplementationOnce(async () => {
        calls.push({ call: 'findOne', inTransaction });
        return headOffice;
      });
      atmClient.deleteAtm.mockImplementation(async () => {
        calls.push({ call: 'deleteAtm', inTransaction });
      });
      snackMachineClient.deleteSnackMachine.mockImplementation(async () => {
        calls.push({ call: 'deleteSnackMachine', inTransaction });
      });
      repository.delete.mockImplementationOnce(async () => {
        calls.push({ call: 'delete', inTransaction });
      });

      await handler.execute(new DeleteHeadOfficeCommand(headOffice.id));

      expect(transactional).toHaveBeenCalledTimes(2);
      expect(calls).toEqual([
        { call: 'findOne', inTransaction: true },
        { call: 'deleteAtm', inTransaction: false },
        { call: 'deleteAtm', inTransaction: false },
        { call: 'deleteSnackMachine', inTransaction: false },
        { call: 'deleteSnackMachine', inTransaction: false },
        { call: 'delete', inTransaction: true },
      ]);
    });

    it('should rethrow a failed ATM delete and keep the head office, after still deleting every other machine', async () => {
      const error = new ServiceUnavailableException();
      atmClient.deleteAtm.mockImplementation(failingFor(firstAtmId, error));

      await expect(handler.execute(new DeleteHeadOfficeCommand(headOffice.id))).rejects.toBe(error);
      expect(atmClient.deleteAtm.mock.calls).toStrictEqual([[firstAtmId.value], [secondAtmId.value]]);
      expect(snackMachineClient.deleteSnackMachine.mock.calls).toStrictEqual([
        [firstSnackMachineId.value],
        [secondSnackMachineId.value],
      ]);
      expect(repository.delete).not.toHaveBeenCalled();
      expect(headOffice.getUncommittedEvents()).toStrictEqual([]);
    });

    it('should rethrow a failed snack machine delete and keep the head office, after still deleting every other machine', async () => {
      const error = new GatewayTimeoutException();
      snackMachineClient.deleteSnackMachine.mockImplementation(failingFor(secondSnackMachineId, error));

      await expect(handler.execute(new DeleteHeadOfficeCommand(headOffice.id))).rejects.toBe(error);
      expect(atmClient.deleteAtm.mock.calls).toStrictEqual([[firstAtmId.value], [secondAtmId.value]]);
      expect(snackMachineClient.deleteSnackMachine.mock.calls).toStrictEqual([
        [firstSnackMachineId.value],
        [secondSnackMachineId.value],
      ]);
      expect(repository.delete).not.toHaveBeenCalled();
      expect(headOffice.getUncommittedEvents()).toStrictEqual([]);
    });

    it('should wait for every machine delete before failing', async () => {
      const error = new ServiceUnavailableException();
      atmClient.deleteAtm.mockRejectedValueOnce(error);
      let finishSnackMachineDelete: () => void = () => undefined;
      snackMachineClient.deleteSnackMachine.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishSnackMachineDelete = resolve;
        }),
      );
      let failed = false;

      const execution = handler.execute(new DeleteHeadOfficeCommand(headOffice.id)).catch((reason: unknown) => {
        failed = true;
        return reason;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(failed).toBe(false);
      finishSnackMachineDelete();
      await expect(execution).resolves.toBe(error);
    });

    it('should rethrow the first failure in machine order, ATMs first, if several machine deletes fail', async () => {
      const atmError = new ServiceUnavailableException();
      atmClient.deleteAtm.mockImplementation(failingFor(secondAtmId, atmError));
      snackMachineClient.deleteSnackMachine.mockImplementation(
        failingFor(firstSnackMachineId, new GatewayTimeoutException()),
      );

      await expect(handler.execute(new DeleteHeadOfficeCommand(headOffice.id))).rejects.toBe(atmError);
      expect(repository.delete).not.toHaveBeenCalled();
      expect(headOffice.getUncommittedEvents()).toStrictEqual([]);
    });

    it('should rethrow a failed head office delete', async () => {
      const error = new Error('connection lost');
      repository.delete.mockRejectedValueOnce(error);

      await expect(handler.execute(new DeleteHeadOfficeCommand(headOffice.id))).rejects.toBe(error);
    });
  });
});
