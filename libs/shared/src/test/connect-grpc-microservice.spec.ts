import { experimental, logVerbosity } from '@grpc/grpc-js';
import { Logger, StandardSchemaValidationPipe } from '@nestjs/common';
import { Transport } from '@nestjs/microservices';
import { connectGrpcMicroservice, type GrpcHybridApp, type GrpcMicroservice } from '../lib/connect-grpc-microservice';
import { GrpcExceptionFilter } from '../lib/grpc-exception.filter';

describe('connectGrpcMicroservice', () => {
  const useGlobalPipes = vi.fn<GrpcMicroservice['useGlobalPipes']>(() => microservice);
  const useGlobalFilters = vi.fn<GrpcMicroservice['useGlobalFilters']>(() => microservice);
  const microservice: GrpcMicroservice = { useGlobalPipes, useGlobalFilters };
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
    expect(useGlobalFilters).toHaveBeenCalledExactlyOnceWith(expect.any(GrpcExceptionFilter));
  });

  it('should log what grpc-js reports through the logger of Nest', () => {
    const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    connectGrpcMicroservice(app, options);

    experimental.log(logVerbosity.ERROR, 'Stream error');

    expect(error).toHaveBeenCalledWith('Stream error', undefined, 'gRPC');
  });
});
