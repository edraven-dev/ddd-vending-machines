import { Injectable } from '@nestjs/common';
import { type CoinsAndNotes, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { CashMove, CashMoveKind } from '../domain/cash-move';
import { CashMoveRepository } from '../domain/cash-move.repository';
import type { HeadOffice } from '../domain/head-office';
import { HeadOfficeRepository } from '../domain/head-office.repository';
import { AtmProtoServiceClient } from '../infrastructure/grpc/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from '../infrastructure/grpc/snack-machine-proto-service.client';

@Injectable()
export class CashMovesService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly cashMoveRepository: CashMoveRepository,
    private readonly atmProtoServiceClient: AtmProtoServiceClient,
    private readonly snackMachineProtoServiceClient: SnackMachineProtoServiceClient,
  ) {}

  startLoadToAtm(headOfficeId: Id, atmId: Id): Promise<CashMove> {
    return this.unitOfWork.run(async () => {
      const headOffice = await this.headOfficeRepository.findOne(headOfficeId, { lock: true });

      if (!headOffice) {
        throw new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`);
      }
      if (!headOffice.hasAtm(atmId)) {
        throw new EntityNotFoundException(`Atm with id ${atmId.value} not found in head office ${headOfficeId.value}`);
      }

      const move = new CashMove(
        Id.generate(),
        CashMoveKind.LoadToAtm,
        headOffice.id,
        atmId,
        headOffice.unloadCash(),
        1,
        new Date(),
      );
      await this.headOfficeRepository.save(headOffice);
      await this.cashMoveRepository.save(move);
      return move;
    });
  }

  startUnloadFromSnackMachine(headOfficeId: Id, snackMachineId: Id): Promise<CashMove> {
    return this.unitOfWork.run(async () => {
      const headOffice = await this.headOfficeRepository.findOne(headOfficeId);

      if (!headOffice) {
        throw new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`);
      }
      if (!headOffice.hasSnackMachine(snackMachineId)) {
        throw new EntityNotFoundException(
          `Snack machine with id ${snackMachineId.value} not found in head office ${headOfficeId.value}`,
        );
      }

      const move = new CashMove(
        Id.generate(),
        CashMoveKind.UnloadFromSnackMachine,
        headOffice.id,
        snackMachineId,
        Money.None,
        1,
        new Date(),
      );
      await this.cashMoveRepository.save(move);
      return move;
    });
  }

  async run(move: CashMove): Promise<void> {
    const unloaded = await this.call(move).catch(async (error: unknown) => {
      if (error instanceof EntityNotFoundException || error instanceof InvalidOperationException) {
        await this.abandon(move, error);
      }
      throw error;
    });
    await this.complete(move, new Money(...unloaded));
  }

  findStale(before: Date): Promise<CashMove[]> {
    return this.unitOfWork.run(async () => this.cashMoveRepository.findStale(before));
  }

  claim(id: Id, before: Date): Promise<CashMove | null> {
    return this.unitOfWork.run(async () => {
      const move = await this.cashMoveRepository.findOne(id, { lock: true });
      if (!move || move.lastAttemptAt >= before) {
        return null;
      }

      move.attempted(new Date());
      await this.cashMoveRepository.save(move);
      return move;
    });
  }

  private async call(move: CashMove): Promise<CoinsAndNotes> {
    if (move.kind === CashMoveKind.UnloadFromSnackMachine) {
      const { money } = await this.snackMachineProtoServiceClient.unloadMoney(move.machineId.value, move.id.value);
      return money;
    }

    await this.atmProtoServiceClient.loadMoney({
      id: move.machineId.value,
      money: move.money.toCoinsAndNotes(),
      operationId: move.id.value,
    });
    return Money.None.toCoinsAndNotes();
  }

  private complete({ id, kind, headOfficeId }: CashMove, unloaded: Money): Promise<void> {
    return this.unitOfWork.run(async () => {
      const headOffice =
        kind === CashMoveKind.UnloadFromSnackMachine
          ? await this.headOfficeRepository.findOne(headOfficeId, { lock: true })
          : null;
      const move = await this.cashMoveRepository.findOne(id, { lock: true });
      if (!move) {
        return;
      }

      await this.credit(headOffice, unloaded);
      await this.cashMoveRepository.delete(move);
    });
  }

  private abandon(
    { id, kind, headOfficeId }: CashMove,
    refusal: EntityNotFoundException | InvalidOperationException,
  ): Promise<void> {
    return this.unitOfWork.run(async () => {
      const headOffice =
        kind === CashMoveKind.LoadToAtm ? await this.headOfficeRepository.findOne(headOfficeId, { lock: true }) : null;
      const move = await this.cashMoveRepository.findOne(id, { lock: true });
      if (!move) {
        return;
      }

      const earlierCallMayStillRun = move.attempts > 1;
      if (earlierCallMayStillRun && refusal instanceof InvalidOperationException) {
        return;
      }

      await this.credit(headOffice, move.money);
      await this.cashMoveRepository.delete(move);
    });
  }

  private async credit(headOffice: HeadOffice | null, cash: Money): Promise<void> {
    if (!headOffice) {
      return;
    }

    headOffice.loadCash(cash);
    await this.headOfficeRepository.save(headOffice);
  }
}
