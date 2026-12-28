import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import type { Atm } from '../../domain/atm';
import { AtmRepository } from '../../domain/atm.repository';
import { GetAtmQuery } from './get-atm.query';

@QueryHandler(GetAtmQuery)
export class GetAtmHandler implements IQueryHandler<GetAtmQuery, Atm> {
  constructor(private readonly atmRepository: AtmRepository) {}

  async execute({ id }: GetAtmQuery) {
    const atm = await this.atmRepository.findOne(id);

    if (!atm) {
      throw new EntityNotFoundException(`Atm with id ${id.value} not found`);
    }

    return atm;
  }
}
