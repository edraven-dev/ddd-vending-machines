import { experimental, logVerbosity } from '@grpc/grpc-js';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { LoggerModule } from '@vending-machines/logger';
import { GrpcLogger } from '../lib/nest/grpc-logger';

@Module({ imports: [LoggerModule], providers: [GrpcLogger] })
class TestModule {}

describe('GrpcLogger', () => {
  it('should log what grpc-js reports, under its own name', async () => {
    const app = await NestFactory.createApplicationContext(TestModule, { logger: false });
    onTestFinished(() => app.close());
    const error = vi.spyOn(Logger, 'error');
    onTestFinished(() => error.mockRestore());

    experimental.log(logVerbosity.ERROR, 'Stream error');

    expect(error).toHaveBeenCalledWith('Stream error', undefined, 'GrpcLogger');
  });
});
