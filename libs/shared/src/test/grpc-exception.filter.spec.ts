import { status } from '@grpc/grpc-js';
import { BadRequestException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { lastValueFrom } from 'rxjs';
import { EntityAlreadyExistsException } from '../lib/application/entity-already-exists.exception';
import { EntityNotFoundException } from '../lib/application/entity-not-found.exception';
import { InvalidOperationException } from '../lib/invalid-operation.exception';
import { GrpcExceptionFilter } from '../lib/nest/grpc-exception.filter';

describe('GrpcExceptionFilter', () => {
  const catchOverGrpc = (exception: Parameters<GrpcExceptionFilter['catch']>[0]) =>
    lastValueFrom(new GrpcExceptionFilter().catch(exception));

  it('should fail with FAILED_PRECONDITION over gRPC', async () => {
    await expect(
      catchOverGrpc(new InvalidOperationException('Cannot unload money during transaction')),
    ).rejects.toEqual({ code: status.FAILED_PRECONDITION, message: 'Cannot unload money during transaction' });
  });

  it('should fail with NOT_FOUND over gRPC', async () => {
    await expect(catchOverGrpc(new EntityNotFoundException('Snack machine not found'))).rejects.toEqual({
      code: status.NOT_FOUND,
      message: 'Snack machine not found',
    });
  });

  it('should fail with INVALID_ARGUMENT over gRPC with every validation message', async () => {
    await expect(catchOverGrpc(new BadRequestException(['id: Invalid UUID', 'money: Too small']))).rejects.toEqual({
      code: status.INVALID_ARGUMENT,
      message: 'id: Invalid UUID; money: Too small',
    });
  });

  it('should fail with ALREADY_EXISTS over gRPC', async () => {
    await expect(catchOverGrpc(new EntityAlreadyExistsException('Atm already exists'))).rejects.toEqual({
      code: status.ALREADY_EXISTS,
      message: 'Atm already exists',
    });
  });

  it('should fail with UNKNOWN over gRPC for other HTTP exceptions', async () => {
    await expect(catchOverGrpc(new ForbiddenException('Not allowed'))).rejects.toEqual({
      code: status.UNKNOWN,
      message: 'Not allowed',
    });
  });

  it('should use the message of an HTTP exception with a plain string response', async () => {
    await expect(catchOverGrpc(new HttpException('Out of order', HttpStatus.SERVICE_UNAVAILABLE))).rejects.toEqual({
      code: status.UNKNOWN,
      message: 'Out of order',
    });
  });
});
