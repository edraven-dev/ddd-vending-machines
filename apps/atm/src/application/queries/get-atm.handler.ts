import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { found } from '@vending-machines/shared/application';
import type { Atm } from '../../domain/atm';
import { AtmRepository } from '../../domain/atm.repository';
import { GetAtmQuery } from './get-atm.query';

@QueryHandler(GetAtmQuery)
export class GetAtmHandler implements IQueryHandler<GetAtmQuery, Atm> {
  constructor(private readonly atmRepository: AtmRepository) {}

  async execute({ id }: GetAtmQuery) {
    return found(await this.atmRepository.findOne(id), 'Atm', id);
  }
}
