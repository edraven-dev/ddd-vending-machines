import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { GetSnackMachineHandler } from '../../../application/queries/get-snack-machine.handler';
import { GetSnackMachineQuery } from '../../../application/queries/get-snack-machine.query';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

describe('GetSnackMachineHandler', () => {
  const snackMachine = new SnackMachine(Id.generate(), 1);
  const repositoryMock = { findOne: vi.fn<SnackMachineRepository['findOne']>(async () => snackMachine) };
  let handler: GetSnackMachineHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GetSnackMachineHandler, { provide: SnackMachineRepository, useValue: repositoryMock }],
    }).compile();

    handler = module.get<GetSnackMachineHandler>(GetSnackMachineHandler);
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

    it('should return the snack machine it found', async () => {
      await expect(handler.execute(new GetSnackMachineQuery(snackMachine.id))).resolves.toBe(snackMachine);
    });
  });
});
