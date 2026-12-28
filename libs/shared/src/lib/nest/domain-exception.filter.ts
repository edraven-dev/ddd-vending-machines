import { ArgumentsHost, BadRequestException, Catch, ConflictException, NotFoundException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { EntityAlreadyExistsException } from '../application/entity-already-exists.exception';
import { EntityNotFoundException } from '../application/entity-not-found.exception';
import { InvalidOperationException } from '../invalid-operation.exception';

type DomainException = InvalidOperationException | EntityNotFoundException | EntityAlreadyExistsException;

const HTTP_EXCEPTION_BY_NAME = {
  InvalidOperationException: BadRequestException,
  EntityNotFoundException: NotFoundException,
  EntityAlreadyExistsException: ConflictException,
};

@Catch(InvalidOperationException, EntityNotFoundException, EntityAlreadyExistsException)
export class DomainExceptionFilter extends BaseExceptionFilter {
  override catch(exception: DomainException, host: ArgumentsHost) {
    return super.catch(new HTTP_EXCEPTION_BY_NAME[exception.name](exception.message), host);
  }
}
