import { MikroORM } from '@mikro-orm/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { SpanKind } from '@opentelemetry/api';
import { ConfigModule } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import type { CreateSnackMachineResponse } from '@vending-machines/proto';
import { Id } from '@vending-machines/shared';
import { grpcClient } from '../../../../../tools/vitest/grpc-client';
import { startApp } from '../../../../../tools/vitest/start-app';
import { snackMachineEnv } from '../../config/snack-machine.env';
import { Snack } from '../../domain/snack';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import SnackEntity from '../../infrastructure/persistence/snack.entity';

describe('The built app once it runs', () => {
  let module: TestingModule;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(snackMachineEnv), LoggerModule, DatabaseModule],
    }).compile();
    await module.init();
    const orm = module.get(MikroORM);
    await orm.schema.clear();
    await orm.em.fork().insertMany(
      SnackEntity,
      [Snack.Chocolate, Snack.Soda, Snack.Gum].map(({ id, name }) => ({ id: id.value, name })),
    );
  });

  afterAll(async () => {
    await module.close();
  });

  it('should trace a gRPC call and an HTTP request and end with code 0 on SIGTERM', async () => {
    let id = '';
    let traceId: string | null = null;

    const { exitCode, entries, spans, metrics } = await startApp({}, async ({ url, grpcUrl }) => {
      const snackMachine = grpcClient(
        grpcUrl,
        'snack-machine/snack-machine.proto',
        'snack_machine.SnackMachineProtoService',
      );
      const created = await snackMachine.call('CreateSnackMachine', { operationId: Id.generate().value });
      ({ id } = created as CreateSnackMachineResponse);
      snackMachine.close();
      const response = await fetch(`${url}/api/snack-machine/${id}`);
      await response.json();
      traceId = response.headers.get('X-Trace-Id');
    });

    expect(exitCode).toBe(0);
    expect(spans.filter(({ kind }) => kind === SpanKind.SERVER)).toMatchObject([
      {
        name: 'grpc.snack_machine.SnackMachineProtoService/CreateSnackMachine',
        attributes: { 'rpc.grpc.status_code': 0 },
      },
      { name: 'GET /api/snack-machine/:id', traceId, attributes: { 'http.response.status_code': 200 } },
    ]);
    expect(entries).toContainEqual(
      expect.objectContaining({
        context: 'LoggerMiddleware',
        msg: `GET /api/snack-machine/${id} 200`,
        trace_id: traceId,
      }),
    );
    expect(metrics.keys()).toContain('http.server.request.duration');
  });
});
