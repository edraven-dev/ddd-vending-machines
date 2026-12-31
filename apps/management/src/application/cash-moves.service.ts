import { Injectable, Logger } from '@nestjs/common';
import { type CoinsAndNotes, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { CashMove, CashMoveKind } from '../domain/cash-move';
import { CashMoveRepository } from '../domain/cash-move.repository';
import type { HeadOffice } from '../domain/head-office';
import { HeadOfficeRepository } from '../domain/head-office.repository';
import { AtmGateway } from './ports/atm.gateway';
import { SnackMachineGateway } from './ports/snack-machine.gateway';

type Refusal = EntityNotFoundException | InvalidOperationException;

const isRefusal = (error: unknown): error is Refusal =>
  error instanceof EntityNotFoundException || error instanceof InvalidOperationException;

@Injectable()
export class CashMovesService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly cashMoveRepository: CashMoveRepository,
    private readonly atmGateway: AtmGateway,
    private readonly snackMachineGateway: SnackMachineGateway,
    private readonly logger: Logger,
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

  /** Returns the money that was moved, or null if the move goes on in the background. */
  async runNow(move: CashMove): Promise<Money | null> {
    return this.run(move).catch((error: unknown) => {
      if (isRefusal(error)) {
        throw error;
      }
      this.logger.warn(`${String(move)} goes on in the background: ${String(error)}`);
      return null;
    });
  }

  async run(move: CashMove): Promise<Money> {
    const answer = await this.call(move).catch(async (error: unknown) => {
      if (isRefusal(error)) {
        await this.abandon(move, error);
      }
      throw error;
    });
    const moved = new Money(...answer);
    await this.complete(move, moved);
    return moved;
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
      return this.snackMachineGateway.unloadMoney(move.machineId, move.id);
    }

    await this.atmGateway.loadMoney(move.machineId, move.money, move.id);
    return move.money.toCoinsAndNotes();
  }

  private complete({ id, kind, headOfficeId }: CashMove, moved: Money): Promise<void> {
    return this.unitOfWork.run(async () => {
      const headOffice =
        kind === CashMoveKind.UnloadFromSnackMachine
          ? await this.headOfficeRepository.findOne(headOfficeId, { lock: true })
          : null;
      const move = await this.cashMoveRepository.findOne(id, { lock: true });
      if (!move) {
        return;
      }

      await this.credit(headOffice, moved);
      await this.cashMoveRepository.delete(move);
    });
  }

  private abandon({ id, kind, headOfficeId }: CashMove, refusal: Refusal): Promise<void> {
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
