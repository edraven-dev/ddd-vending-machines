import { GatewayTimeoutException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { z } from 'zod';
import { CashMovesService } from '../../application/cash-moves.service';
import { AtmGateway } from '../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../application/ports/snack-machine.gateway';
import { CashMove, CashMoveKind } from '../../domain/cash-move';
import { CashMoveRepository } from '../../domain/cash-move.repository';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';

describe('CashMovesService', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');
  const later = new Date('2026-12-10T12:00:42.000Z');
  const headOfficeId = Id.generate();
  const atmId = Id.generate();
  const snackMachineId = Id.generate();
  const headOfficeCash = new Money(1, 2, 3, 4, 5, 6);
  const calls: string[] = [];
  const savedHeadOfficeCash: Money[] = [];
  const savedMoveAttempts: { attempts: number; lastAttemptAt: Date }[] = [];
  let transactionCount = 0;
  let currentTransaction = 0;
  let storedHeadOffice: HeadOffice | null = null;
  let storedMove: CashMove | null = null;
  let service: CashMovesService;

  const where = (): string => (currentTransaction ? `in transaction ${currentTransaction}` : 'outside a transaction');

  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    await new Promise((resolve) => setImmediate(resolve)); // a real transaction doesn't start at once either
    transactionCount += 1;
    const outer = currentTransaction;
    currentTransaction = transactionCount;
    try {
      return await callback();
    } finally {
      currentTransaction = outer;
    }
  });
  const headOfficeRepository = {
    findOne: vi.fn<HeadOfficeRepository['findOne']>(async (_id, options) => {
      calls.push(`find the head office${options?.lock ? ' with a lock' : ''} ${where()}`);
      return storedHeadOffice;
    }),
    save: vi.fn<HeadOfficeRepository['save']>(async (headOffice) => {
      calls.push(`save the head office ${where()}`);
      savedHeadOfficeCash.push(headOffice.cash);
    }),
  };
  const cashMoveRepository = {
    findOne: vi.fn<CashMoveRepository['findOne']>(async (_id, options) => {
      calls.push(`find the move${options?.lock ? ' with a lock' : ''} ${where()}`);
      return storedMove;
    }),
    findStale: vi.fn<CashMoveRepository['findStale']>(async () => {
      calls.push(`find the stale moves ${where()}`);
      return [];
    }),
    save: vi.fn<CashMoveRepository['save']>(async (move) => {
      calls.push(`save the move ${where()}`);
      savedMoveAttempts.push({ attempts: move.attempts, lastAttemptAt: move.lastAttemptAt });
    }),
    delete: vi.fn<CashMoveRepository['delete']>(async () => {
      calls.push(`delete the move ${where()}`);
    }),
  };
  const atmGateway = {
    loadMoney: vi.fn<AtmGateway['loadMoney']>(async () => {
      calls.push(`load the atm ${where()}`);
    }),
  };
  const snackMachineGateway = {
    unloadMoney: vi.fn<SnackMachineGateway['unloadMoney']>(async () => {
      calls.push(`unload the snack machine ${where()}`);
      return [0, 0, 0, 1, 1, 0];
    }),
  };

  const logger = { warn: vi.fn<Logger['warn']>() };

  const theAtmFails = (error: unknown): void => {
    atmGateway.loadMoney.mockImplementationOnce(async () => {
      calls.push(`load the atm ${where()}`);
      throw error;
    });
  };

  const theSnackMachineFails = (error: unknown): void => {
    snackMachineGateway.unloadMoney.mockImplementationOnce(async () => {
      calls.push(`unload the snack machine ${where()}`);
      throw error;
    });
  };

  const aHeadOffice = (cash: Money): HeadOffice => {
    const headOffice = new HeadOffice(headOfficeId, [atmId], [snackMachineId], new Date('2026-12-11T12:00:00.000Z'));
    headOffice.cash = cash;
    return headOffice;
  };

  const aLoadMove = (): CashMove =>
    new CashMove(Id.generate(), CashMoveKind.LoadToAtm, headOfficeId, atmId, new Money(1, 2, 3, 4, 5, 6), 1, now);

  const anUnloadMove = (): CashMove =>
    new CashMove(Id.generate(), CashMoveKind.UnloadFromSnackMachine, headOfficeId, snackMachineId, Money.None, 1, now);

  const storedCopyOf = (move: CashMove, attempts = move.attempts): CashMove =>
    new CashMove(move.id, move.kind, move.headOfficeId, move.machineId, move.money, attempts, move.lastAttemptAt);

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CashMovesService,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeRepository, useValue: headOfficeRepository },
        { provide: CashMoveRepository, useValue: cashMoveRepository },
        { provide: AtmGateway, useValue: atmGateway },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
        { provide: Logger, useValue: logger },
      ],
    }).compile();

    service = module.get(CashMovesService);
  });

  beforeEach(() => {
    calls.length = 0;
    savedHeadOfficeCash.length = 0;
    savedMoveAttempts.length = 0;
    transactionCount = 0;
    storedHeadOffice = aHeadOffice(headOfficeCash);
    storedMove = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  describe('#startLoadToAtm', () => {
    it('should lock the head office, move its cash into a new load move and save both, in one transaction', async () => {
      vi.useFakeTimers({ now, toFake: ['Date'] });

      const move = await service.startLoadToAtm(headOfficeId, atmId);

      expect(calls).toStrictEqual([
        'find the head office with a lock in transaction 1',
        'save the head office in transaction 1',
        'save the move in transaction 1',
      ]);
      expect(headOfficeRepository.findOne.mock.calls).toStrictEqual([[headOfficeId, { lock: true }]]);
      expect(headOfficeRepository.save.mock.calls).toStrictEqual([[storedHeadOffice]]);
      expect(savedHeadOfficeCash).toStrictEqual([Money.None]);
      expect(cashMoveRepository.save.mock.calls).toStrictEqual([[move]]);
      expect(move.kind).toBe(CashMoveKind.LoadToAtm);
      expect(move.headOfficeId).toStrictEqual(headOfficeId);
      expect(move.machineId).toStrictEqual(atmId);
      expect(move.money).toStrictEqual(headOfficeCash);
      expect(move.attempts).toBe(1);
      expect(move.lastAttemptAt).toStrictEqual(now);
    });

    it('should give every move a new UUID v7 as its operation id', async () => {
      const first = await service.startLoadToAtm(headOfficeId, atmId);
      const second = await service.startLoadToAtm(headOfficeId, atmId);

      expect(z.uuidv7().safeParse(first.id.value).success).toBe(true);
      expect(z.uuidv7().safeParse(second.id.value).success).toBe(true);
      expect(first.id.equals(second.id)).toBe(false);
    });

    it('should move nothing when the head office has no cash', async () => {
      storedHeadOffice = aHeadOffice(Money.None);

      const move = await service.startLoadToAtm(headOfficeId, atmId);

      expect(move.money).toStrictEqual(Money.None);
      expect(cashMoveRepository.save.mock.calls).toStrictEqual([[move]]);
    });

    it('should throw EntityNotFoundException and save nothing when the head office does not exist', async () => {
      storedHeadOffice = null;

      await expect(service.startLoadToAtm(headOfficeId, atmId)).rejects.toThrow(
        new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`),
      );

      expect(headOfficeRepository.save).not.toHaveBeenCalled();
      expect(cashMoveRepository.save).not.toHaveBeenCalled();
    });

    it('should throw EntityNotFoundException, save nothing and keep the cash when the atm is not in the head office', async () => {
      const otherAtmId = Id.generate();

      await expect(service.startLoadToAtm(headOfficeId, otherAtmId)).rejects.toThrow(
        new EntityNotFoundException(`Atm with id ${otherAtmId.value} not found in head office ${headOfficeId.value}`),
      );

      expect(storedHeadOffice?.cash).toStrictEqual(headOfficeCash);
      expect(headOfficeRepository.save).not.toHaveBeenCalled();
      expect(cashMoveRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('#startUnloadFromSnackMachine', () => {
    it('should read the head office without a lock and save a new unload move with no money, in one transaction', async () => {
      vi.useFakeTimers({ now, toFake: ['Date'] });

      const move = await service.startUnloadFromSnackMachine(headOfficeId, snackMachineId);

      expect(calls).toStrictEqual(['find the head office in transaction 1', 'save the move in transaction 1']);
      expect(headOfficeRepository.findOne.mock.calls).toStrictEqual([[headOfficeId]]);
      expect(cashMoveRepository.save.mock.calls).toStrictEqual([[move]]);
      expect(z.uuidv7().safeParse(move.id.value).success).toBe(true);
      expect(move.kind).toBe(CashMoveKind.UnloadFromSnackMachine);
      expect(move.headOfficeId).toStrictEqual(headOfficeId);
      expect(move.machineId).toStrictEqual(snackMachineId);
      expect(move.money).toStrictEqual(Money.None);
      expect(move.attempts).toBe(1);
      expect(move.lastAttemptAt).toStrictEqual(now);
    });

    it('should leave the cash of the head office alone until the snack machine is unloaded', async () => {
      await service.startUnloadFromSnackMachine(headOfficeId, snackMachineId);

      expect(storedHeadOffice?.cash).toStrictEqual(headOfficeCash);
      expect(headOfficeRepository.save).not.toHaveBeenCalled();
    });

    it('should throw EntityNotFoundException and save nothing when the head office does not exist', async () => {
      storedHeadOffice = null;

      await expect(service.startUnloadFromSnackMachine(headOfficeId, snackMachineId)).rejects.toThrow(
        new EntityNotFoundException(`Head office with id ${headOfficeId.value} not found`),
      );

      expect(cashMoveRepository.save).not.toHaveBeenCalled();
    });

    it('should throw EntityNotFoundException and save nothing when the snack machine is not in the head office', async () => {
      const otherSnackMachineId = Id.generate();

      await expect(service.startUnloadFromSnackMachine(headOfficeId, otherSnackMachineId)).rejects.toThrow(
        new EntityNotFoundException(
          `Snack machine with id ${otherSnackMachineId.value} not found in head office ${headOfficeId.value}`,
        ),
      );

      expect(cashMoveRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('#run', () => {
    const lockTheHeadOffice = 'find the head office with a lock in transaction 1';
    const lockTheMove = 'find the move with a lock in transaction 1';

    describe('a load to an atm', () => {
      it('should load the money of the move into its atm under the operation id of the move, outside a transaction', async () => {
        const move = aLoadMove();
        storedMove = storedCopyOf(move);

        await service.run(move);

        expect(atmGateway.loadMoney.mock.calls).toStrictEqual([[atmId, new Money(1, 2, 3, 4, 5, 6), move.id]]);
        expect(calls[0]).toBe('load the atm outside a transaction');
        expect(snackMachineGateway.unloadMoney).not.toHaveBeenCalled();
      });

      it('should lock the move and delete it once the atm has loaded the money, without touching the head office', async () => {
        const move = aLoadMove();
        storedMove = storedCopyOf(move);

        await expect(service.run(move)).resolves.toStrictEqual(move.money);

        expect(calls).toStrictEqual([
          'load the atm outside a transaction',
          'find the move with a lock in transaction 1',
          'delete the move in transaction 1',
        ]);
        expect(cashMoveRepository.findOne.mock.calls).toStrictEqual([[move.id, { lock: true }]]);
        expect(cashMoveRepository.delete.mock.calls).toStrictEqual([[storedMove]]);
        expect(headOfficeRepository.findOne).not.toHaveBeenCalled();
        expect(headOfficeRepository.save).not.toHaveBeenCalled();
      });

      it.each([
        { name: 'EntityNotFoundException', error: new EntityNotFoundException('Atm with id 1 not found') },
        { name: 'InvalidOperationException', error: new InvalidOperationException('Money cannot be negative') },
      ])(
        'should lock the head office before the move, refund the money of the move and delete the move on $name, then rethrow it',
        async ({ error }) => {
          storedHeadOffice = aHeadOffice(Money.Dollar);
          const move = aLoadMove();
          storedMove = storedCopyOf(move);
          theAtmFails(error);

          await expect(service.run(move)).rejects.toBe(error);

          expect(calls).toStrictEqual([
            'load the atm outside a transaction',
            'find the head office with a lock in transaction 1',
            'find the move with a lock in transaction 1',
            'save the head office in transaction 1',
            'delete the move in transaction 1',
          ]);
          expect(cashMoveRepository.findOne.mock.calls).toStrictEqual([[move.id, { lock: true }]]);
          expect(headOfficeRepository.findOne.mock.calls).toStrictEqual([[headOfficeId, { lock: true }]]);
          expect(headOfficeRepository.save.mock.calls).toStrictEqual([[storedHeadOffice]]);
          expect(savedHeadOfficeCash).toStrictEqual([Money.add(Money.Dollar, new Money(1, 2, 3, 4, 5, 6))]);
          expect(cashMoveRepository.delete.mock.calls).toStrictEqual([[storedMove]]);
          expect(cashMoveRepository.save).not.toHaveBeenCalled();
        },
      );

      it.each([
        { name: 'GatewayTimeoutException', error: new GatewayTimeoutException() },
        { name: 'ServiceUnavailableException', error: new ServiceUnavailableException() },
        { name: 'any other error', error: new Error('13 INTERNAL: Internal server error') },
      ])('should leave the move for a retry on $name and rethrow it', async ({ error }) => {
        const move = aLoadMove();
        storedMove = storedCopyOf(move);
        theAtmFails(error);

        await expect(service.run(move)).rejects.toBe(error);

        expect(calls).toStrictEqual(['load the atm outside a transaction']);
      });

      it('should delete the move without a refund when its head office is gone', async () => {
        storedHeadOffice = null;
        const move = aLoadMove();
        storedMove = storedCopyOf(move);
        const error = new EntityNotFoundException('Atm with id 1 not found');
        theAtmFails(error);

        await expect(service.run(move)).rejects.toBe(error);

        expect(calls).toStrictEqual([
          'load the atm outside a transaction',
          'find the head office with a lock in transaction 1',
          'find the move with a lock in transaction 1',
          'delete the move in transaction 1',
        ]);
        expect(headOfficeRepository.save).not.toHaveBeenCalled();
      });
    });

    describe('an unload from a snack machine', () => {
      it('should unload the snack machine of the move under the operation id of the move, outside a transaction', async () => {
        const move = anUnloadMove();
        storedMove = storedCopyOf(move);

        await service.run(move);

        expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([[snackMachineId, move.id]]);
        expect(calls[0]).toBe('unload the snack machine outside a transaction');
        expect(atmGateway.loadMoney).not.toHaveBeenCalled();
      });

      it('should lock the head office before the move, credit the unloaded money and delete the move, in one transaction', async () => {
        const move = anUnloadMove();
        storedMove = storedCopyOf(move);

        await expect(service.run(move)).resolves.toStrictEqual(new Money(0, 0, 0, 1, 1, 0));

        expect(calls).toStrictEqual([
          'unload the snack machine outside a transaction',
          'find the head office with a lock in transaction 1',
          'find the move with a lock in transaction 1',
          'save the head office in transaction 1',
          'delete the move in transaction 1',
        ]);
        expect(cashMoveRepository.findOne.mock.calls).toStrictEqual([[move.id, { lock: true }]]);
        expect(headOfficeRepository.findOne.mock.calls).toStrictEqual([[headOfficeId, { lock: true }]]);
        expect(headOfficeRepository.save.mock.calls).toStrictEqual([[storedHeadOffice]]);
        expect(savedHeadOfficeCash).toStrictEqual([Money.add(headOfficeCash, new Money(0, 0, 0, 1, 1, 0))]);
        expect(cashMoveRepository.delete.mock.calls).toStrictEqual([[storedMove]]);
      });

      it.each([
        { name: 'EntityNotFoundException', error: new EntityNotFoundException('Snack machine with id 1 not found') },
        {
          name: 'InvalidOperationException',
          error: new InvalidOperationException('Cannot unload money during transaction'),
        },
      ])('should delete the move without crediting anything on $name, then rethrow it', async ({ error }) => {
        const move = anUnloadMove();
        storedMove = storedCopyOf(move);
        theSnackMachineFails(error);

        await expect(service.run(move)).rejects.toBe(error);

        expect(calls).toStrictEqual([
          'unload the snack machine outside a transaction',
          'find the move with a lock in transaction 1',
          'delete the move in transaction 1',
        ]);
        expect(cashMoveRepository.delete.mock.calls).toStrictEqual([[storedMove]]);
        expect(headOfficeRepository.findOne).not.toHaveBeenCalled();
        expect(headOfficeRepository.save).not.toHaveBeenCalled();
      });

      it.each([
        { name: 'GatewayTimeoutException', error: new GatewayTimeoutException() },
        { name: 'ServiceUnavailableException', error: new ServiceUnavailableException() },
        { name: 'any other error', error: new Error('13 INTERNAL: Internal server error') },
      ])('should leave the move for a retry on $name and rethrow it', async ({ error }) => {
        const move = anUnloadMove();
        storedMove = storedCopyOf(move);
        theSnackMachineFails(error);

        await expect(service.run(move)).rejects.toBe(error);

        expect(calls).toStrictEqual(['unload the snack machine outside a transaction']);
      });

      it('should delete the move without a credit when its head office is gone', async () => {
        storedHeadOffice = null;
        const move = anUnloadMove();
        storedMove = storedCopyOf(move);

        await service.run(move);

        expect(calls).toStrictEqual([
          'unload the snack machine outside a transaction',
          'find the head office with a lock in transaction 1',
          'find the move with a lock in transaction 1',
          'delete the move in transaction 1',
        ]);
        expect(headOfficeRepository.save).not.toHaveBeenCalled();
      });

      it('should leave the move for a retry when the snack machine answers with money that is not valid', async () => {
        const move = anUnloadMove();
        storedMove = storedCopyOf(move);
        snackMachineGateway.unloadMoney.mockImplementationOnce(async () => [-1, 0, 0, 0, 0, 0]);

        await expect(service.run(move)).rejects.toThrow(
          new InvalidOperationException('Money components cannot be negative'),
        );

        expect(cashMoveRepository.findOne).not.toHaveBeenCalled();
        expect(cashMoveRepository.save).not.toHaveBeenCalled();
        expect(cashMoveRepository.delete).not.toHaveBeenCalled();
      });
    });

    describe.each([
      {
        kind: 'a load to an atm',
        aMove: aLoadMove,
        theMachineFails: theAtmFails,
        locksOnSuccess: [lockTheMove],
        locksOnRefusal: [lockTheHeadOffice, lockTheMove],
      },
      {
        kind: 'an unload from a snack machine',
        aMove: anUnloadMove,
        theMachineFails: theSnackMachineFails,
        locksOnSuccess: [lockTheHeadOffice, lockTheMove],
        locksOnRefusal: [lockTheMove],
      },
    ])('$kind whose move is gone by the time the call returns', (kind) => {
      it('should change nothing when the call succeeds', async () => {
        await service.run(kind.aMove());

        expect(calls.slice(1)).toStrictEqual(kind.locksOnSuccess);
      });

      it('should change nothing and rethrow when the machine refuses the move', async () => {
        const error = new EntityNotFoundException('not found');
        kind.theMachineFails(error);

        await expect(service.run(kind.aMove())).rejects.toBe(error);

        expect(calls.slice(1)).toStrictEqual(kind.locksOnRefusal);
      });
    });

    describe.each([
      {
        kind: 'a load to an atm',
        aMove: aLoadMove,
        theMachineFails: theAtmFails,
        locks: [lockTheHeadOffice, lockTheMove],
      },
      {
        kind: 'an unload from a snack machine',
        aMove: anUnloadMove,
        theMachineFails: theSnackMachineFails,
        locks: [lockTheMove],
      },
    ])('$kind that was called before', ({ aMove, theMachineFails, locks }) => {
      it.each([
        { name: 'a retry', attempts: 2 },
        { name: 'its first call, but a retry has started since', attempts: 1 },
      ])(
        'should keep the move when the machine refuses $name with InvalidOperationException, then rethrow it',
        async ({ attempts }) => {
          const started = aMove();
          const move = storedCopyOf(started, attempts);
          storedMove = storedCopyOf(started, 2);
          const error = new InvalidOperationException('Cannot unload money during transaction');
          theMachineFails(error);

          await expect(service.run(move)).rejects.toBe(error);

          expect(calls.slice(1)).toStrictEqual(locks);
        },
      );
    });

    it('should refund a load and delete its move when a retry finds the atm gone, then rethrow it', async () => {
      const move = storedCopyOf(aLoadMove(), 2);
      storedMove = storedCopyOf(move);
      const error = new EntityNotFoundException('Atm with id 1 not found');
      theAtmFails(error);

      await expect(service.run(move)).rejects.toBe(error);

      expect(savedHeadOfficeCash).toStrictEqual([Money.add(headOfficeCash, move.money)]);
      expect(cashMoveRepository.delete.mock.calls).toStrictEqual([[storedMove]]);
    });

    it('should delete the move of an unload when a retry finds the snack machine gone, then rethrow it', async () => {
      const move = storedCopyOf(anUnloadMove(), 2);
      storedMove = storedCopyOf(move);
      const error = new EntityNotFoundException('Snack machine with id 1 not found');
      theSnackMachineFails(error);

      await expect(service.run(move)).rejects.toBe(error);

      expect(headOfficeRepository.save).not.toHaveBeenCalled();
      expect(cashMoveRepository.delete.mock.calls).toStrictEqual([[storedMove]]);
    });

    it('should reject with the error of the last step, without a refund, when deleting the move fails', async () => {
      const move = aLoadMove();
      storedMove = storedCopyOf(move);
      const error = new Error('Connection terminated unexpectedly');
      cashMoveRepository.delete.mockRejectedValueOnce(error);

      await expect(service.run(move)).rejects.toBe(error);

      expect(cashMoveRepository.save).not.toHaveBeenCalled();
      expect(headOfficeRepository.save).not.toHaveBeenCalled();
      expect(transactional).toHaveBeenCalledOnce();
    });
  });

  describe('#runNow', () => {
    it.each([
      { name: 'loaded into the atm', aMove: aLoadMove, moved: new Money(1, 2, 3, 4, 5, 6) },
      { name: 'taken out of the snack machine', aMove: anUnloadMove, moved: new Money(0, 0, 0, 1, 1, 0) },
    ])('should return the money that was $name', async ({ aMove, moved }) => {
      await expect(service.runNow(aMove())).resolves.toStrictEqual(moved);
    });

    it('should return null and log why when the atm does not answer, because the move is retried', async () => {
      const move = aLoadMove();
      storedMove = storedCopyOf(move);
      theAtmFails(new ServiceUnavailableException());

      await expect(service.runNow(move)).resolves.toBeNull();

      expect(cashMoveRepository.delete).not.toHaveBeenCalled();
      expect(logger.warn.mock.calls).toStrictEqual([
        [
          `Cash move ${move.id.value} (load-to-atm, head office ${move.headOfficeId.value}, machine ${move.machineId.value}) goes on in the background: ServiceUnavailableException: Service Unavailable`,
        ],
      ]);
    });

    it('should return null when the cash has moved but the move could not be ended', async () => {
      const move = anUnloadMove();
      storedMove = storedCopyOf(move);
      cashMoveRepository.delete.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

      await expect(service.runNow(move)).resolves.toBeNull();
    });

    it.each([
      new EntityNotFoundException('Atm with id 1 not found'),
      new InvalidOperationException('Money cannot be negative'),
    ])('should rethrow the refusal of the atm: $message', async (error) => {
      theAtmFails(error);

      await expect(service.runNow(aLoadMove())).rejects.toBe(error);

      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('#claim', () => {
    const before = new Date('2026-12-10T12:00:12.000Z');

    const aMoveLastAttemptedAt = (lastAttemptAt: Date): CashMove =>
      new CashMove(Id.generate(), CashMoveKind.LoadToAtm, headOfficeId, atmId, Money.Dollar, 2, lastAttemptAt);

    it('should lock the move, count an attempt made now and return the move, in one transaction', async () => {
      vi.useFakeTimers({ now: later, toFake: ['Date'] });
      const move = aMoveLastAttemptedAt(new Date(before.getTime() - 1));
      storedMove = move;

      await expect(service.claim(move.id, before)).resolves.toBe(move);

      expect(calls).toStrictEqual(['find the move with a lock in transaction 1', 'save the move in transaction 1']);
      expect(cashMoveRepository.findOne.mock.calls).toStrictEqual([[move.id, { lock: true }]]);
      expect(cashMoveRepository.save.mock.calls).toStrictEqual([[move]]);
      expect(savedMoveAttempts).toStrictEqual([{ attempts: 3, lastAttemptAt: later }]);
    });

    it('should return null and save nothing when the move is gone', async () => {
      await expect(service.claim(Id.generate(), before)).resolves.toBeNull();

      expect(calls).toStrictEqual(['find the move with a lock in transaction 1']);
    });

    it.each([
      { name: 'at', lastAttemptAt: before },
      { name: 'after', lastAttemptAt: later },
    ])(
      'should return null and save nothing when the move was last attempted $name the given time',
      async ({ lastAttemptAt }) => {
        const move = aMoveLastAttemptedAt(lastAttemptAt);
        storedMove = move;

        await expect(service.claim(move.id, before)).resolves.toBeNull();

        expect(calls).toStrictEqual(['find the move with a lock in transaction 1']);
        expect(move).toMatchObject({ attempts: 2, lastAttemptAt });
      },
    );
  });

  describe('#findStale', () => {
    it('should find the moves last attempted before the given time, in one transaction', async () => {
      const before = new Date('2026-12-10T11:59:30.000Z');
      const moves = [aLoadMove(), anUnloadMove()];
      cashMoveRepository.findStale.mockImplementationOnce(async () => {
        calls.push(`find the stale moves ${where()}`);
        return moves;
      });

      await expect(service.findStale(before)).resolves.toBe(moves);

      expect(cashMoveRepository.findStale.mock.calls).toStrictEqual([[before]]);
      expect(calls).toStrictEqual(['find the stale moves in transaction 1']);
    });
  });
});
