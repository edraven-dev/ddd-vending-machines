import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { GetSnackMachineHandler } from '../../../application/queries/get-snack-machine.handler';
import { GetSnackMachineQuery } from '../../../application/queries/get-snack-machine.query';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';
import { SnackMachineDto } from '../../../infrastructure/http/dto/snack-machine.dto';

describe('GetSnackMachineHandler', () => {
  const snackMachine = new SnackMachine(Id.generate());
  const repositoryMock = { findOne: vi.fn<SnackMachineRepository['findOne']>(async () => snackMachine) };
  let handler: GetSnackMachineHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GetSnackMachineHandler, { provide: SnackMachineRepository, useValue: repositoryMock }],
    }).compile();

    handler = module.get<GetSnackMachineHandler>(GetSnackMachineHandler);
  });

  beforeEach(() => {
    snackMachine.returnMoney();
  });

  describe('#execute', () => {
    it('should call SnackMachineRepository.findOne with correct id', async () => {
      const id = snackMachine.id;

      await handler.execute(new GetSnackMachineQuery(id));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id);
    });

    it('should throw EntityNotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;

      await expect(handler.execute(new GetSnackMachineQuery(id))).rejects.toThrow(EntityNotFoundException);
    });

    it('should return SnackMachineDto with correct data', async () => {
      snackMachine.insertMoney(Money.FiveDollar);
      const id = snackMachine.id;

      const result = await handler.execute(new GetSnackMachineQuery(id));

      expect(result).toBeInstanceOf(SnackMachineDto);
      expect(result.id).toBe(id.value);
      expect(result.moneyInside.amount).toBe('$5.00');
      expect(result.moneyInTransaction.amount).toBe('$5.00');
    });
  });
});
