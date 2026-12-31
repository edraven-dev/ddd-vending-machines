import { type ServiceError, status } from '@grpc/grpc-js';
import { GatewayTimeoutException, type LoggerService, ServiceUnavailableException } from '@nestjs/common';
import { InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { catchError, type Observable, of, throwError } from 'rxjs';

const toException = (error: ServiceError, logger: LoggerService) => {
  switch (error.code) {
    case status.FAILED_PRECONDITION:
      return new InvalidOperationException(error.details);
    case status.NOT_FOUND:
      return new EntityNotFoundException(error.details);
    case status.UNAVAILABLE:
    case status.UNKNOWN:
      logger.warn(`${status[error.code]}: ${error.details}`);
      return new ServiceUnavailableException();
    case status.DEADLINE_EXCEEDED:
      logger.warn(`${status[error.code]}: ${error.details}`);
      return new GatewayTimeoutException();
    default:
      return error;
  }
};

export const mapGrpcErrors =
  (logger: LoggerService) =>
  <T>(source: Observable<T>): Observable<T> =>
    source.pipe(catchError((error: ServiceError) => throwError(() => toException(error, logger))));

/** For create calls: only an earlier call with the same id can have created the machine, so it counts as done. */
export const ignoreAlreadyExists = (source: Observable<void>): Observable<void> =>
  source.pipe(
    catchError((error: ServiceError) =>
      error.code === status.ALREADY_EXISTS ? of(undefined) : throwError(() => error),
    ),
  );
