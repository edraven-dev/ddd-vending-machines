import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import type { Response } from 'express';
import { AddAtmCommand } from '../../../application/commands/add-atm.command';
import { AddSnackMachineCommand } from '../../../application/commands/add-snack-machine.command';
import { CreateHeadOfficeCommand } from '../../../application/commands/create-head-office.command';
import { LoadCashToAtmCommand } from '../../../application/commands/load-cash-to-atm.command';
import { UnloadCashFromSnackMachineCommand } from '../../../application/commands/unload-cash-from-snack-machine.command';
import { GetHeadOfficeQuery } from '../../../application/queries/get-head-office.query';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeDto } from '../../../infrastructure/http/dto/head-office.dto';
import { ManagementController } from '../../../infrastructure/http/management.controller';

describe('ManagementController', () => {
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const queryBus = {
    execute: vi.fn<QueryBus['execute']>(async () => ({
      headOffice: new HeadOffice(Id.generate(), [], [], new Date()),
      cashMoves: [],
    })),
  };
  const response = { status: vi.fn<Response['status']>() } as unknown as Response;
  let controller: ManagementController;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ManagementController],
      providers: [
        { provide: CommandBus, useValue: commandBus },
        { provide: QueryBus, useValue: queryBus },
      ],
    }).compile();

    controller = module.get<ManagementController>(ManagementController);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#getById', () => {
    it('should execute GetHeadOfficeQuery', async () => {
      const id = Id.generate();

      await controller.getById(id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetHeadOfficeQuery(id));
    });
  });

  describe('#create', () => {
    const headOffice = new HeadOffice(Id.generate(), [Id.generate()], [Id.generate()], new Date());

    beforeEach(() => {
      commandBus.execute.mockResolvedValueOnce(headOffice);
    });

    it('should execute CreateHeadOfficeCommand', async () => {
      await controller.create();

      expect(commandBus.execute.mock.calls).toStrictEqual([[new CreateHeadOfficeCommand()]]);
    });

    it('should return the head office that the command created, without a query that could fail', async () => {
      await expect(controller.create()).resolves.toStrictEqual(new HeadOfficeDto(headOffice, []));

      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });

  describe('#addAtm', () => {
    it('should execute AddAtmCommand and return the id of the new ATM', async () => {
      const id = Id.generate();
      const atmId = Id.generate();
      commandBus.execute.mockResolvedValueOnce(atmId);

      await expect(controller.addAtm(id)).resolves.toEqual({ id: atmId.value });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new AddAtmCommand(id)]);
    });
  });

  describe('#addSnackMachine', () => {
    it('should execute AddSnackMachineCommand and return the id of the new snack machine', async () => {
      const id = Id.generate();
      const snackMachineId = Id.generate();
      commandBus.execute.mockResolvedValueOnce(snackMachineId);

      await expect(controller.addSnackMachine(id)).resolves.toEqual({ id: snackMachineId.value });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new AddSnackMachineCommand(id)]);
    });
  });

  describe('#loadCashToAtm', () => {
    it('should execute LoadCashToAtmCommand and return the cash that was moved', async () => {
      const id = Id.generate();
      const atmId = Id.generate();
      commandBus.execute.mockResolvedValueOnce(Money.Dollar);

      await expect(controller.loadCashToAtm(id, atmId, response)).resolves.toEqual({ cashMoved: { amount: '$1.00' } });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new LoadCashToAtmCommand(id, atmId)]);
      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });

  describe('#unloadCashFromSnackMachine', () => {
    it('should execute UnloadCashFromSnackMachineCommand and return the cash that was moved', async () => {
      const id = Id.generate();
      const snackMachineId = Id.generate();
      commandBus.execute.mockResolvedValueOnce(Money.Dollar);

      await expect(controller.unloadCashFromSnackMachine(id, snackMachineId, response)).resolves.toEqual({
        cashMoved: { amount: '$1.00' },
      });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([
        new UnloadCashFromSnackMachineCommand(id, snackMachineId),
      ]);
      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });
});
