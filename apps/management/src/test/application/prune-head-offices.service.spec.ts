import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { Test, type TestingModule } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { DeleteHeadOfficeCommand } from '../../application/commands/delete-head-office.command';
import { PruneHeadOfficesService } from '../../application/prune-head-offices.service';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';

describe('PruneHeadOfficesService', () => {
  const expiredHeadOffices = [
    new HeadOffice(Id.generate(), [Id.generate()], [Id.generate()], new Date()),
    new HeadOffice(Id.generate(), [Id.generate()], [Id.generate()], new Date()),
  ];
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const repository = { findExpired: vi.fn<HeadOfficeRepository['findExpired']>(() => expiredHeadOffices) };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let service: PruneHeadOfficesService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        PruneHeadOfficesService,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: CommandBus, useValue: commandBus },
        { provide: HeadOfficeRepository, useValue: repository },
      ],
    }).compile();

    service = module.get(PruneHeadOfficesService);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('#pruneExpired', () => {
    it('should find the head offices that expired at least an hour ago', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-13T12:00:00.000Z'));

      await service.pruneExpired(() => false);

      expect(repository.findExpired).toHaveBeenCalledWith(new Date('2026-11-13T11:00:00.000Z'));
    });

    it('should dispatch one DeleteHeadOfficeCommand per expired head office', async () => {
      await service.pruneExpired(() => false);

      expect(commandBus.execute.mock.calls).toStrictEqual(
        expiredHeadOffices.map((headOffice) => [new DeleteHeadOfficeCommand(headOffice.id)]),
      );
    });

    it('should find the head offices in a transaction and dispatch the commands outside of it', async () => {
      const calls: { call: string; inTransaction: boolean }[] = [];
      repository.findExpired.mockImplementationOnce(() => {
        calls.push({ call: 'findExpired', inTransaction });
        return expiredHeadOffices;
      });
      commandBus.execute.mockImplementation(async () => {
        calls.push({ call: 'execute', inTransaction });
      });

      await service.pruneExpired(() => false);

      expect(transactional).toHaveBeenCalledOnce();
      expect(calls).toEqual([
        { call: 'findExpired', inTransaction: true },
        { call: 'execute', inTransaction: false },
        { call: 'execute', inTransaction: false },
      ]);
    });

    it('should warn about a head office that was not pruned and still prune the others', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const [failing, pruned] = expiredHeadOffices;
      commandBus.execute.mockRejectedValueOnce(new ServiceUnavailableException());

      await expect(service.pruneExpired(() => false)).resolves.toBeUndefined();

      expect(commandBus.execute.mock.calls).toStrictEqual([
        [new DeleteHeadOfficeCommand(failing.id)],
        [new DeleteHeadOfficeCommand(pruned.id)],
      ]);
      expect(warn).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(
        `Head office ${failing.id.value} not pruned, retrying on the next run: ServiceUnavailableException: Service Unavailable`,
        'PruneHeadOfficesService',
      );
    });

    describe('when more than ten head offices have expired', () => {
      const headOffices = Array.from(
        { length: 25 },
        () => new HeadOffice(Id.generate(), [Id.generate()], [Id.generate()], new Date()),
      );

      beforeEach(() => {
        repository.findExpired.mockReturnValueOnce(headOffices);
      });

      it('should delete ten at a time', async () => {
        const running: number[] = [];
        let count = 0;
        commandBus.execute.mockImplementation(async () => {
          count += 1;
          running.push(count);
          await new Promise(setImmediate);
          count -= 1;
        });

        await service.pruneExpired(() => false);

        expect(commandBus.execute.mock.calls).toStrictEqual(
          headOffices.map((headOffice) => [new DeleteHeadOfficeCommand(headOffice.id)]),
        );
        expect(Math.max(...running)).toBe(10);
      });

      it('should leave the rest to the next run when the app closes', async () => {
        await service.pruneExpired(() => commandBus.execute.mock.calls.length > 0);

        expect(commandBus.execute).toHaveBeenCalledTimes(10);
      });
    });
  });
});
