import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { GrpcExceptionFilter as NestGrpcExceptionFilter, Transport } from '@nestjs/microservices';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { EventEmitter } from 'node:events';
import {
  connectGrpcMicroservice,
  type GrpcHybridApp,
  type GrpcMicroservice,
} from '../lib/nest/connect-grpc-microservice';
import { GrpcExceptionFilter } from '../lib/nest/grpc-exception.filter';

describe('connectGrpcMicroservice', () => {
  const useGlobalGuards = vi.fn<GrpcMicroservice['useGlobalGuards']>(() => microservice);
  const useGlobalPipes = vi.fn<GrpcMicroservice['useGlobalPipes']>(() => microservice);
  const useGlobalFilters = vi.fn<GrpcMicroservice['useGlobalFilters']>(() => microservice);
  const microservice: GrpcMicroservice = { useGlobalGuards, useGlobalPipes, useGlobalFilters };
  const app = { connectMicroservice: vi.fn<GrpcHybridApp['connectMicroservice']>(() => microservice) };
  const options = { package: 'atm', protoPath: 'atm/atm.proto', url: 'localhost:40051' };

  it('should connect a gRPC microservice that starts with the application and lets calls in flight finish on close', () => {
    connectGrpcMicroservice(app, options);

    expect(app.connectMicroservice).toHaveBeenCalledExactlyOnceWith(
      { transport: Transport.GRPC, options: { ...options, gracefulShutdown: true } },
      { deferInitialization: true },
    );
  });

  it('should validate payloads and turn exceptions into gRPC errors on the connected microservice', () => {
    const connected = connectGrpcMicroservice(app, options);

    expect(connected).toBe(microservice);
    expect(useGlobalPipes).toHaveBeenCalledExactlyOnceWith(expect.any(StandardSchemaValidationPipe));
    expect(useGlobalFilters).toHaveBeenCalledExactlyOnceWith(
      expect.any(NestGrpcExceptionFilter),
      expect.any(GrpcExceptionFilter),
    );
  });

  it.each([
    { state: 'an unanswered', isRecording: true, ends: 1 },
    { state: 'an answered', isRecording: false, ends: 0 },
  ])('should end the span of $state call $ends times when the call is over', async ({ isRecording, ends }) => {
    const span = trace.wrapSpanContext({ traceId: '1'.repeat(32), spanId: '2'.repeat(16), traceFlags: 1 });
    vi.spyOn(span, 'isRecording').mockReturnValue(isRecording);
    const setStatus = vi.spyOn(span, 'setStatus');
    const end = vi.spyOn(span, 'end');
    const getActiveSpan = vi.spyOn(trace, 'getActiveSpan').mockReturnValue(span);
    onTestFinished(() => getActiveSpan.mockRestore());
    const call = new EventEmitter();
    connectGrpcMicroservice(app, options);
    const [[guard]] = useGlobalGuards.mock.calls;

    expect(await guard.canActivate(new ExecutionContextHost([undefined, undefined, call]))).toBe(true);
    expect(end).not.toHaveBeenCalled();
    call.emit('cancelled');

    expect(end).toHaveBeenCalledTimes(ends);
    expect(setStatus.mock.calls).toEqual(isRecording ? [[{ code: SpanStatusCode.ERROR, message: 'cancelled' }]] : []);
  });
});
