import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { Injectable, Provider } from '@nestjs/common';
import { UnitOfWork } from '../application/unit-of-work';

@Injectable()
export class MikroOrmUnitOfWork implements UnitOfWork {
  constructor(private readonly orm: MikroORM) {} // MikroORM needed for @CreateRequestContext() and @Transactional()

  @CreateRequestContext()
  @Transactional()
  async run<T>(work: () => Promise<T>): Promise<T> {
    return work();
  }
}

export const UnitOfWorkProvider: Provider = {
  provide: UnitOfWork,
  useClass: MikroOrmUnitOfWork,
};
