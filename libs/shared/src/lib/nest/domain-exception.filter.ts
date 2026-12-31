import { ArgumentsHost, BadRequestException, Catch, NotFoundException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { EntityNotFoundException } from '../application/entity-not-found.exception';
import { InvalidOperationException } from '../invalid-operation.exception';

type DomainException = InvalidOperationException | EntityNotFoundException;

const HTTP_EXCEPTION_BY_NAME = {
  InvalidOperationException: BadRequestException,
  EntityNotFoundException: NotFoundException,
};

@Catch(InvalidOperationException, EntityNotFoundException)
export class DomainExceptionFilter extends BaseExceptionFilter {
  override catch(exception: DomainException, host: ArgumentsHost) {
    return super.catch(new HTTP_EXCEPTION_BY_NAME[exception.name](exception.message), host);
  }
}
