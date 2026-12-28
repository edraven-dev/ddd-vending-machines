import { GatewayTimeoutException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { CashMovesService } from '../../../application/cash-moves.service';
import { LoadCashToAtmCommand } from '../../../application/commands/load-cash-to-atm.command';
import { LoadCashToAtmHandler } from '../../../application/commands/load-cash-to-atm.handler';
import { CashMove, CashMoveKind } from '../../../domain/cash-move';

describe('LoadCashToAtmHandler', () => {
  const headOfficeId = Id.generate();
  const atmId = Id.generate();
  const move = new CashMove(Id.generate(), CashMoveKind.LoadToAtm, headOfficeId, atmId, Money.Dollar, 0, new Date());
  const cashMovesService = {
    startLoadToAtm: vi.fn<CashMovesService['startLoadToAtm']>(async () => move),
    run: vi.fn<CashMovesService['run']>(async () => undefined),
  };
  let handler: LoadCashToAtmHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [LoadCashToAtmHandler, { provide: CashMovesService, useValue: cashMovesService }],
    }).compile();

    handler = module.get<LoadCashToAtmHandler>(LoadCashToAtmHandler);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('#execute', () => {
    it('should start a load of the cash of the head office to the atm, then run it', async () => {
      await handler.execute(new LoadCashToAtmCommand(headOfficeId, atmId));

      expect(cashMovesService.startLoadToAtm.mock.calls).toStrictEqual([[headOfficeId, atmId]]);
      expect(cashMovesService.run.mock.calls).toStrictEqual([[move]]);
      expect(cashMovesService.startLoadToAtm.mock.invocationCallOrder[0]).toBeLessThan(
        cashMovesService.run.mock.invocationCallOrder[0],
      );
    });

    it('should wait until the move has run', async () => {
      let ran = false;
      cashMovesService.run.mockImplementationOnce(async () => {
        await Promise.resolve();
        ran = true;
      });

      await handler.execute(new LoadCashToAtmCommand(headOfficeId, atmId));

      expect(ran).toBe(true);
    });

    it('should rethrow the error of the start and run nothing', async () => {
      const error = new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`);
      cashMovesService.startLoadToAtm.mockRejectedValueOnce(error);

      await expect(handler.execute(new LoadCashToAtmCommand(headOfficeId, atmId))).rejects.toBe(error);

      expect(cashMovesService.run).not.toHaveBeenCalled();
    });

    it('should rethrow the error of the run unchanged', async () => {
      const error = new GatewayTimeoutException();
      cashMovesService.run.mockRejectedValueOnce(error);

      await expect(handler.execute(new LoadCashToAtmCommand(headOfficeId, atmId))).rejects.toBe(error);
    });
  });
});
