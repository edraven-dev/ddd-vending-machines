import { type sendUnaryData, Server, ServerCredentials, type ServerUnaryCall } from '@grpc/grpc-js';
import { type AnyDefinition, loadSync, type ServiceDefinition } from '@grpc/proto-loader';
import { GatewayTimeoutException, Logger } from '@nestjs/common';
import { type ClientGrpcProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import type { AtmProtoService } from '@vending-machines/proto';
import { Id, Money } from '@vending-machines/shared';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { lastValueFrom } from 'rxjs';
import { ATM_PROTO_SERVICE, GrpcAtmGateway } from '../../../infrastructure/grpc/grpc-atm.gateway';

const isServiceDefinition = (definition: AnyDefinition | undefined): definition is ServiceDefinition =>
  definition !== undefined && !('format' in definition);

describe('GrpcAtmGateway against a gRPC server - e2e', () => {
  const deadlineMs = 200;
  const timerResolutionMs = 2;
  const protoDir = dirname(createRequire(import.meta.url).resolve('@vending-machines/proto/package.json'));
  const protoPath = join(protoDir, 'src/lib/atm/atm.proto');
  const server = new Server();
  const deadlinesSeenByServer: number[] = [];
  const loadsSeenByServer: unknown[] = [];
  let grpcClient: ClientGrpcProxy;
  let gateway: GrpcAtmGateway;

  const recordDeadline = (call: ServerUnaryCall<unknown, unknown>): void => {
    const deadline = call.getDeadline();
    deadlinesSeenByServer.push(deadline instanceof Date ? deadline.getTime() : deadline);
  };

  const loadMoney = (): Promise<void> => gateway.loadMoney(Id.generate(), new Money(1, 1, 1, 1, 1, 1), Id.generate());

  beforeAll(async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const definition = loadSync(protoPath)['atm.AtmProtoService'];
    assert(isServiceDefinition(definition), 'atm.proto should define the AtmProtoService service');
    server.addService(definition, {
      loadMoney: (call: ServerUnaryCall<unknown, unknown>) => {
        recordDeadline(call);
        loadsSeenByServer.push(call.request);
      },
      createAtm: (call: ServerUnaryCall<unknown, unknown>, callback: sendUnaryData<object>) => {
        recordDeadline(call);
        callback(null, { id: Id.generate().value });
      },
    });
    const port = await new Promise<number>((resolve, reject) => {
      server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (error, boundPort) =>
        error ? reject(error) : resolve(boundPort),
      );
    });
    grpcClient = ClientProxyFactory.create({
      transport: Transport.GRPC,
      options: { package: 'atm', protoPath, url: `127.0.0.1:${port}` },
    });
    const service = grpcClient.getService<AtmProtoService>('AtmProtoService');
    await lastValueFrom(service.createAtm({ operationId: Id.generate().value }));
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        GrpcAtmGateway,
        { provide: ATM_PROTO_SERVICE, useValue: service },
        { provide: ConfigService, useValue: new ConfigService({ GRPC_DEADLINE_MS: deadlineMs }) },
      ],
    }).compile();
    gateway = module.get(GrpcAtmGateway);
  });

  beforeEach(() => {
    deadlinesSeenByServer.length = 0;
    loadsSeenByServer.length = 0;
  });

  afterAll(() => {
    grpcClient.close();
    server.forceShutdown();
    vi.restoreAllMocks();
  });

  it('should send the server a deadline 200 ms after the call starts', async () => {
    const startedAt = Date.now();

    await expect(loadMoney()).rejects.toBeInstanceOf(GatewayTimeoutException);

    await vi.waitFor(() => expect(deadlinesSeenByServer).toHaveLength(1));
    const [deadline] = deadlinesSeenByServer;
    expect(deadline).toBeGreaterThanOrEqual(startedAt + deadlineMs);
    expect(deadline).toBeLessThan(startedAt + deadlineMs + 1_000);
  });

  it('should send the server the atm id, the money and the operation id', async () => {
    const id = Id.generate();
    const operationId = Id.generate();

    await expect(gateway.loadMoney(id, new Money(1, 2, 3, 4, 5, 6), operationId)).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );

    await vi.waitFor(() => expect(loadsSeenByServer).toHaveLength(1));
    expect(loadsSeenByServer).toStrictEqual([
      { id: id.value, money: [1, 2, 3, 4, 5, 6], operationId: operationId.value },
    ]);
  });

  it('should fail with GatewayTimeoutException once the server has not answered by the deadline', async () => {
    const start = performance.now();

    await expect(loadMoney()).rejects.toBeInstanceOf(GatewayTimeoutException);

    const elapsed = performance.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(deadlineMs - timerResolutionMs);
    expect(elapsed).toBeLessThan(2_000);
  });

  it('should give a call made after a timed-out call a deadline of its own', async () => {
    await expect(loadMoney()).rejects.toBeInstanceOf(GatewayTimeoutException);
    const startedAt = Date.now();
    const start = performance.now();

    await expect(loadMoney()).rejects.toBeInstanceOf(GatewayTimeoutException);

    const elapsed = performance.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(deadlineMs - timerResolutionMs);
    expect(elapsed).toBeLessThan(2_000);
    await vi.waitFor(() => expect(deadlinesSeenByServer).toHaveLength(2));
    expect(deadlinesSeenByServer[1]).toBeGreaterThanOrEqual(startedAt + deadlineMs);
  });

  it('should resolve a call that the server answers before the deadline', async () => {
    const startedAt = Date.now();

    await gateway.create(Id.generate());

    expect(deadlinesSeenByServer).toHaveLength(1);
    const [deadline] = deadlinesSeenByServer;
    expect(deadline).toBeGreaterThanOrEqual(startedAt + deadlineMs);
    expect(deadline).toBeLessThan(startedAt + deadlineMs + 1_000);
  });
});
