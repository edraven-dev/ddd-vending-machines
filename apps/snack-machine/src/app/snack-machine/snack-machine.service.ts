import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Id } from '@vending-machines/shared';
import type { UnloadMoneyDto } from '@vending-machines/shared/nest';
import { MoneyUnloads } from './money-unloads.interface';
import { SnackMachineRepository } from './snack-machine.repository.interface';

@Injectable()
export class SnackMachineService {
  constructor(
    private readonly orm: MikroORM,
    private readonly snackMachineRepository: SnackMachineRepository,
    private readonly moneyUnloads: MoneyUnloads,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async unloadMoney(id: Id, operationId: Id): Promise<UnloadMoneyDto> {
    const unloaded = await this.moneyUnloads.find(operationId);
    if (unloaded) {
      return { money: unloaded.toCoinsAndNotes() };
    }

    const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
    if (!snackMachine) {
      throw new NotFoundException(`Snack machine with id ${id.value} not found`);
    }

    const unloadedWhileWaiting = await this.moneyUnloads.find(operationId);
    if (unloadedWhileWaiting) {
      return { money: unloadedWhileWaiting.toCoinsAndNotes() };
    }

    const money = snackMachine.unloadMoney();
    await this.moneyUnloads.record(operationId, id, money);
    await this.snackMachineRepository.save(snackMachine);

    return { money: money.toCoinsAndNotes() };
  }
}
