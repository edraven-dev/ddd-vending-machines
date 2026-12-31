import { type sendUnaryData, Server, ServerCredentials, type ServerUnaryCall, status } from '@grpc/grpc-js';
import { MikroORM } from '@mikro-orm/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { SpanKind } from '@opentelemetry/api';
import { ConfigModule } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import { Id, Money } from '@vending-machines/shared';
import { loadService } from '../../../../../tools/vitest/grpc-client';
import { startApp } from '../../../../../tools/vitest/start-app';
import { managementEnv } from '../../config/management.env';
import { CashMove, CashMoveKind } from '../../domain/cash-move';
import CashMoveEntity from '../../infrastructure/persistence/cash-move.entity';
import { CashMoveMapper } from '../../infrastructure/persistence/cash-move.mapper';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

const EVERY_SECOND = '* * * * * *';

describe('The built app once it runs', () => {
  const machines = new Server();
  const callsSeenByMachines: { method: string; traceId: string | undefined }[] = [];
  const machinesEnv = { ATM_GRPC_URL: '', SNACK_MACHINE_GRPC_URL: '' };
  let module: TestingModule;
  let orm: MikroORM;

  const see = (call: ServerUnaryCall<unknown, unknown>): void => {
    const [traceparent] = call.metadata.get('traceparent');
    callsSeenByMachines.push({ method: call.getPath(), traceId: traceparent?.toString().split('-')[1] });
  };

  const accept = (call: ServerUnaryCall<unknown, unknown>, callback: sendUnaryData<object>): void => {
    see(call);
    callback(null, { id: Id.generate().value });
  };

  const createHeadOffice = async (url: string) => {
    const response = await fetch(`${url}/api/management`, { method: 'POST' });
    const { id, snackMachineIds } = await response.json();
    return { id, snackMachineId: snackMachineIds[0], traceId: response.headers.get('X-Trace-Id') };
  };

  /** Adds a cash move that the job leaves alone for an hour. */
  const addWaitingMove = async (headOfficeId: string, attempts: number) => {
    const inAnHour = new Date(Date.now() + 3_600_000);
    const [id, machineId] = [Id.generate(), Id.generate()];
    const kind = CashMoveKind.LoadToAtm;
    const move = new CashMove(id, kind, Id.from(headOfficeId), machineId, Money.Dollar, attempts, inAnHour);
    const em = orm.em.fork();
    em.create(CashMoveEntity, CashMoveMapper.toPersistence(move));
    await em.flush();
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    await orm.schema.clear();

    machines.addService(loadService('atm/atm.proto', 'atm.AtmProtoService'), { CreateAtm: accept });
    machines.addService(loadService('snack-machine/snack-machine.proto', 'snack_machine.SnackMachineProtoService'), {
      CreateSnackMachine: accept,
      UnloadMoney: (call: ServerUnaryCall<unknown, unknown>, callback: sendUnaryData<object>) => {
        const isFirst = callsSeenByMachines.every(({ method }) => !method.endsWith('/UnloadMoney'));
        see(call);
        callback(isFirst ? { code: status.UNAVAILABLE } : null, { money: [1, 0, 0, 0, 0, 0] });
      },
    });
    const port = await new Promise<number>((resolve, reject) => {
      machines.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (error, boundPort) =>
        error ? reject(error) : resolve(boundPort),
      );
    });
    machinesEnv.ATM_GRPC_URL = `127.0.0.1:${port}`;
    machinesEnv.SNACK_MACHINE_GRPC_URL = `127.0.0.1:${port}`;
  });

  beforeEach(() => {
    callsSeenByMachines.length = 0;
  });

  afterAll(async () => {
    machines.forceShutdown();
    await module.close();
  });

  it('should pass the trace of a request on to the machines, give each run of a job its own and end with code 0 on SIGTERM', async () => {
    const runsIn = (entries: Record<string, unknown>[]) =>
      entries.filter(({ context }) => context === 'PruneInboxProcessor').map(({ trace_id }) => trace_id);
    let traceId: string | null = null;

    const { checks, exitCode, entries, spans, metrics } = await startApp(
      { ...machinesEnv, PRUNE_INBOX_CRON: EVERY_SECOND },
      async (app) => {
        ({ traceId } = await createHeadOffice(app.url));
        await vi.waitFor(() => expect(runsIn(app.entries()).length).toBeGreaterThan(1), { timeout: 10_000 });
      },
    );

    expect(checks).toEqual(['database', 'redis']);
    expect(exitCode).toBe(0);
    expect(spans.filter(({ kind }) => kind === SpanKind.SERVER)).toMatchObject([
      { name: 'POST /api/management', traceId, attributes: { 'http.response.status_code': 201 } },
    ]);
    expect(entries).toContainEqual(
      expect.objectContaining({ context: 'LoggerMiddleware', msg: 'POST /api/management 201', trace_id: traceId }),
    );
    expect(callsSeenByMachines).toHaveLength(2);
    expect(callsSeenByMachines).toEqual(
      expect.arrayContaining([
        { method: '/atm.AtmProtoService/CreateAtm', traceId },
        { method: '/snack_machine.SnackMachineProtoService/CreateSnackMachine', traceId },
      ]),
    );
    const runs = spans.filter(({ name }) => name === 'process prune-inbox').map((span) => span.traceId);
    expect(new Set(runs).size).toBeGreaterThan(1);
    expect(runsIn(entries)).toEqual(runs);
    expect(metrics.keys()).toContain('http.server.request.duration');
    expect(metrics.get('cash_moves.in_flight')).toBe(0);
    expect(metrics.get('cash_moves.max_attempts')).toBe(0);
  });

  it('should retry a cash move in the trace of the request that started it and measure the others', async () => {
    const retriesIn = (entries: Record<string, unknown>[]) =>
      entries.filter(({ context }) => context === 'RetryCashMovesProcessor');
    let traceId: string | null = null;

    const { entries, metrics } = await startApp(
      { ...machinesEnv, RETRY_CASH_MOVES_CRON: EVERY_SECOND },
      async (app) => {
        const { id, snackMachineId } = await createHeadOffice(app.url);
        const response = await fetch(
          `${app.url}/api/management/${id}/unload-cash-from-snack-machine/${snackMachineId}`,
          {
            method: 'POST',
          },
        );
        expect(response.status).toBe(202);
        traceId = response.headers.get('X-Trace-Id');
        // The job leaves a move alone for 30 s after each attempt
        await orm.em.fork().nativeUpdate(CashMoveEntity, { headOffice: id }, { lastAttemptAt: new Date(0) });
        await vi.waitFor(() => expect(retriesIn(app.entries())).toHaveLength(1), { timeout: 10_000 });
        await addWaitingMove(id, 7);
        await addWaitingMove(id, 2);
      },
    );

    expect(retriesIn(entries)).toMatchObject([
      { msg: expect.stringContaining('finished on attempt 2'), trace_id: traceId },
    ]);
    expect(callsSeenByMachines.slice(-2)).toEqual([
      { method: '/snack_machine.SnackMachineProtoService/UnloadMoney', traceId },
      { method: '/snack_machine.SnackMachineProtoService/UnloadMoney', traceId },
    ]);
    expect(metrics.get('cash_moves.in_flight')).toBe(2);
    expect(metrics.get('cash_moves.max_attempts')).toBe(7);
  });

  it('should add an atm and a snack machine to a head office', async () => {
    await startApp(machinesEnv, async ({ url }) => {
      const { id } = await createHeadOffice(url);
      const headOfficeUrl = `${url}/api/management/${id}`;

      const atm = await fetch(`${headOfficeUrl}/add-atm`, { method: 'POST' });
      const snackMachine = await fetch(`${headOfficeUrl}/add-snack-machine`, { method: 'POST' });

      expect([atm.status, snackMachine.status]).toEqual([201, 201]);
      const headOffice = await (await fetch(headOfficeUrl)).json();
      expect(headOffice.atmIds).toContain((await atm.json()).id);
      expect(headOffice.snackMachineIds).toContain((await snackMachine.json()).id);
    });
  });

  it('should log what grpc-js reports', async () => {
    // It can't use such a proxy, says so and goes on without it
    const { entries } = await startApp({ ...machinesEnv, grpc_proxy: 'socks5://127.0.0.1:1' }, async ({ url }) => {
      await createHeadOffice(url);
    });

    expect(entries).toContainEqual(expect.objectContaining({ level: 'error', context: 'GrpcLogger' }));
  });
});
