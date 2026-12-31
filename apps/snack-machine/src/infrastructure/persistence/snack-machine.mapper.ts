import { RequiredEntityData } from '@mikro-orm/core';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { Slot } from '../../domain/slot';
import { Snack } from '../../domain/snack';
import { SnackMachine } from '../../domain/snack-machine';
import { SnackPile } from '../../domain/snack-pile';
import type { SnackPileEmbeddable } from './slot.entity';
import SnackMachineEntity from './snack-machine.entity';
import { SnackMapper } from './snack.mapper';

export class SnackMachineMapper {
  // oxlint-disable-next-line no-empty-function
  private constructor() {}

  static toDomain(entity: SnackMachineEntity): SnackMachine {
    const snackMachine = new SnackMachine(
      Id.from(entity.id),
      entity.number,
      entity.slots
        .map((slot) => new Slot(Id.from(slot.id), slot.position, SnackMachineMapper.toSnackPile(slot.snackPile)))
        .toSorted((a, b) => a.position - b.position),
    );
    snackMachine.moneyInside = new Money(
      entity.money.oneCentCount,
      entity.money.tenCentCount,
      entity.money.quarterCount,
      entity.money.oneDollarCount,
      entity.money.fiveDollarCount,
      entity.money.twentyDollarCount,
    );
    snackMachine.moneyInTransaction = new Currency(entity.moneyInTransaction);
    return snackMachine;
  }

  static toPersistence(snackMachine: SnackMachine) {
    const { oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount } =
      snackMachine.moneyInside;
    return {
      id: snackMachine.id.value,
      number: snackMachine.number,
      money: { oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount },
      moneyInTransaction: snackMachine.moneyInTransaction.format({ symbol: '' }),
      slots: snackMachine.slots.map((slot) => ({
        id: slot.id.value,
        position: slot.position,
        snackPile: {
          quantity: slot.snackPile.quantity,
          price: slot.snackPile.price.format({ symbol: '' }),
          snack: slot.snackPile.snack.equals(Snack.None) ? null : slot.snackPile.snack.id.value,
        },
      })),
    } satisfies RequiredEntityData<SnackMachineEntity>;
  }

  private static toSnackPile({ snack, quantity, price }: SnackPileEmbeddable): SnackPile {
    return snack === null ? SnackPile.Empty : new SnackPile(SnackMapper.toDomain(snack), quantity, new Currency(price));
  }
}
