import { status } from '@grpc/grpc-js';
import { Catch, HttpException, HttpStatus, RpcExceptionFilter } from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { InvalidOperationException } from '../invalid-operation.exception';

const GRPC_STATUS_BY_HTTP_STATUS: Partial<Record<number, status>> = {
  [HttpStatus.BAD_REQUEST]: status.INVALID_ARGUMENT,
  [HttpStatus.NOT_FOUND]: status.NOT_FOUND,
  [HttpStatus.CONFLICT]: status.ALREADY_EXISTS,
};

@Catch(HttpException, InvalidOperationException)
export class GrpcExceptionFilter implements RpcExceptionFilter<HttpException | InvalidOperationException> {
  catch(exception: HttpException | InvalidOperationException): Observable<never> {
    if (exception instanceof InvalidOperationException) {
      return throwError(() => ({ code: status.FAILED_PRECONDITION, message: exception.message }));
    }

    const response = exception.getResponse();
    const message = typeof response === 'object' && 'message' in response ? response.message : undefined;

    return throwError(() => ({
      code: GRPC_STATUS_BY_HTTP_STATUS[exception.getStatus()] ?? status.UNKNOWN,
      message: Array.isArray(message) ? message.join('; ') : exception.message,
    }));
  }
}
