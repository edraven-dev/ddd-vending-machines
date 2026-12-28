import { GatewayTimeoutException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { CashMovesService } from '../../../application/cash-moves.service';
import { UnloadCashFromSnackMachineCommand } from '../../../application/commands/unload-cash-from-snack-machine.command';
import { UnloadCashFromSnackMachineHandler } from '../../../application/commands/unload-cash-from-snack-machine.handler';
import { CashMove, CashMoveKind } from '../../../domain/cash-move';

describe('UnloadCashFromSnackMachineHandler', () => {
  const headOfficeId = Id.generate();
  const snackMachineId = Id.generate();
  const move = new CashMove(
    Id.generate(),
    CashMoveKind.UnloadFromSnackMachine,
    headOfficeId,
    snackMachineId,
    Money.None,
    0,
    new Date(),
  );
  const cashMovesService = {
    startUnloadFromSnackMachine: vi.fn<CashMovesService['startUnloadFromSnackMachine']>(async () => move),
    run: vi.fn<CashMovesService['run']>(async () => undefined),
  };
  let handler: UnloadCashFromSnackMachineHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UnloadCashFromSnackMachineHandler, { provide: CashMovesService, useValue: cashMovesService }],
    }).compile();

    handler = module.get<UnloadCashFromSnackMachineHandler>(UnloadCashFromSnackMachineHandler);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('#execute', () => {
    it('should start an unload of the snack machine into the head office, then run it', async () => {
      await handler.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId));

      expect(cashMovesService.startUnloadFromSnackMachine.mock.calls).toStrictEqual([[headOfficeId, snackMachineId]]);
      expect(cashMovesService.run.mock.calls).toStrictEqual([[move]]);
      expect(cashMovesService.startUnloadFromSnackMachine.mock.invocationCallOrder[0]).toBeLessThan(
        cashMovesService.run.mock.invocationCallOrder[0],
      );
    });

    it('should wait until the move has run', async () => {
      let ran = false;
      cashMovesService.run.mockImplementationOnce(async () => {
        await Promise.resolve();
        ran = true;
      });

      await handler.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId));

      expect(ran).toBe(true);
    });

    it('should rethrow the error of the start and run nothing', async () => {
      const error = new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`);
      cashMovesService.startUnloadFromSnackMachine.mockRejectedValueOnce(error);

      await expect(handler.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId))).rejects.toBe(
        error,
      );

      expect(cashMovesService.run).not.toHaveBeenCalled();
    });

    it('should rethrow the error of the run unchanged', async () => {
      const error = new GatewayTimeoutException();
      cashMovesService.run.mockRejectedValueOnce(error);

      await expect(handler.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId))).rejects.toBe(
        error,
      );
    });
  });
});
