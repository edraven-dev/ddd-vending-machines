import { Injectable } from '@nestjs/common';
import type { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../domain/snack-machine.repository';
import { MoneyUnloads } from './ports/money-unloads';

@Injectable()
export class SnackMachineService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
    private readonly moneyUnloads: MoneyUnloads,
  ) {}

  unloadMoney(id: Id, operationId: Id): Promise<Money> {
    return this.unitOfWork.run(async () => {
      const unloaded = await this.moneyUnloads.find(operationId);
      if (unloaded) {
        return unloaded;
      }

      const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
      if (!snackMachine) {
        throw new EntityNotFoundException(`Snack machine with id ${id.value} not found`);
      }

      const unloadedWhileWaiting = await this.moneyUnloads.find(operationId);
      if (unloadedWhileWaiting) {
        return unloadedWhileWaiting;
      }

      const money = snackMachine.unloadMoney();
      await this.moneyUnloads.record(operationId, id, money);
      await this.snackMachineRepository.save(snackMachine);

      return money;
    });
  }
}
