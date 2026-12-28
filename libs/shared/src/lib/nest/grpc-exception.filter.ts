import { status } from '@grpc/grpc-js';
import { Catch, HttpException, HttpStatus, RpcExceptionFilter } from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { EntityAlreadyExistsException } from '../application/entity-already-exists.exception';
import { EntityNotFoundException } from '../application/entity-not-found.exception';
import { InvalidOperationException } from '../invalid-operation.exception';

type DomainException = InvalidOperationException | EntityNotFoundException | EntityAlreadyExistsException;

const GRPC_STATUS_BY_NAME: Record<DomainException['name'], status> = {
  InvalidOperationException: status.FAILED_PRECONDITION,
  EntityNotFoundException: status.NOT_FOUND,
  EntityAlreadyExistsException: status.ALREADY_EXISTS,
};

@Catch(HttpException, InvalidOperationException, EntityNotFoundException, EntityAlreadyExistsException)
export class GrpcExceptionFilter implements RpcExceptionFilter<HttpException | DomainException> {
  catch(exception: HttpException | DomainException): Observable<never> {
    if (!(exception instanceof HttpException)) {
      return throwError(() => ({ code: GRPC_STATUS_BY_NAME[exception.name], message: exception.message }));
    }

    const response = exception.getResponse();
    const message = typeof response === 'object' && 'message' in response ? response.message : undefined;

    return throwError(() => ({
      code: exception.getStatus() === HttpStatus.BAD_REQUEST ? status.INVALID_ARGUMENT : status.UNKNOWN,
      message: Array.isArray(message) ? message.join('; ') : exception.message,
    }));
  }
}
