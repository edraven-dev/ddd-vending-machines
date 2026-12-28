import { Provider, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { DomainExceptionFilter } from './domain-exception.filter';

export const ValidationProvider: Provider = {
  provide: APP_PIPE,
  useClass: StandardSchemaValidationPipe,
};

export const DomainExceptionFilterProvider: Provider = {
  provide: APP_FILTER,
  useClass: DomainExceptionFilter,
};
