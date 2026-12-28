import { Injectable } from '@nestjs/common';
import { type Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { AtmRepository } from '../domain/atm.repository';
import { MoneyLoads } from './ports/money-loads';

@Injectable()
export class AtmService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly atmRepository: AtmRepository,
    private readonly moneyLoads: MoneyLoads,
  ) {}

  loadMoney(id: Id, money: Money, operationId: Id): Promise<void> {
    return this.unitOfWork.run(async () => {
      if (await this.moneyLoads.exists(operationId)) {
        return;
      }

      const atm = await this.atmRepository.findOne(id, { lock: true });
      if (!atm) {
        throw new EntityNotFoundException(`Atm with id ${id.value} not found`);
      }

      if (!(await this.moneyLoads.tryRecord(operationId, id))) {
        return;
      }

      atm.loadMoney(money);
      await this.atmRepository.save(atm);
    });
  }
}
