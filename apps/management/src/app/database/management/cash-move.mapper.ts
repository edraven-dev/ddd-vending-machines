import { RequiredEntityData } from '@mikro-orm/core';
import { Id, Money } from '@vending-machines/shared';
import { CashMove } from '../../management/cash-move';
import CashMoveEntity from './cash-move.entity';

export class CashMoveMapper {
  // oxlint-disable-next-line no-empty-function
  private constructor() {}

  static toDomain(entity: CashMoveEntity): CashMove {
    return new CashMove(
      Id.from(entity.id),
      entity.kind,
      Id.from(entity.headOffice.id),
      Id.from(entity.machineId),
      new Money(
        entity.money.oneCentCount,
        entity.money.tenCentCount,
        entity.money.quarterCount,
        entity.money.oneDollarCount,
        entity.money.fiveDollarCount,
        entity.money.twentyDollarCount,
      ),
      entity.attempts,
      entity.lastAttemptAt,
    );
  }

  static toPersistence(move: CashMove): RequiredEntityData<CashMoveEntity> {
    return {
      id: move.id.value,
      kind: move.kind,
      headOffice: move.headOfficeId.value,
      machineId: move.machineId.value,
      money: {
        oneCentCount: move.money.oneCentCount,
        tenCentCount: move.money.tenCentCount,
        quarterCount: move.money.quarterCount,
        oneDollarCount: move.money.oneDollarCount,
        fiveDollarCount: move.money.fiveDollarCount,
        twentyDollarCount: move.money.twentyDollarCount,
      },
      attempts: move.attempts,
      lastAttemptAt: move.lastAttemptAt,
    };
  }
}
