import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Id, UnloadMoneyDto } from '@vending-machines/shared';
import { SnackMachineRepository } from './snack-machine.repository.interface';

@Injectable()
export class SnackMachineService {
  constructor(
    private readonly orm: MikroORM,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async unloadMoney(id: Id): Promise<UnloadMoneyDto> {
    const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
    if (!snackMachine) {
      throw new NotFoundException(`Snack machine with id ${id.value} not found`);
    }

    const money = snackMachine.unloadMoney();
    await this.snackMachineRepository.save(snackMachine);

    return {
      money: [
        money.oneCentCount,
        money.tenCentCount,
        money.quarterCount,
        money.oneDollarCount,
        money.fiveDollarCount,
        money.twentyDollarCount,
      ],
    };
  }
}
