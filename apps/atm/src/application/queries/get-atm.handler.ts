import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { MoneyDto } from '@vending-machines/shared/nest';
import { AtmRepository } from '../../domain/atm.repository';
import { AtmDto } from '../../infrastructure/http/dto/atm.dto';
import { GetAtmQuery } from './get-atm.query';

@QueryHandler(GetAtmQuery)
export class GetAtmHandler implements IQueryHandler<GetAtmQuery, AtmDto> {
  constructor(private readonly atmRepository: AtmRepository) {}

  async execute({ id }: GetAtmQuery) {
    const atm = await this.atmRepository.findOne(id);

    if (!atm) {
      throw new EntityNotFoundException(`Atm with id ${id.value} not found`);
    }

    return new AtmDto(atm.id.value, new MoneyDto(atm.moneyInside.amount), new MoneyDto(atm.moneyCharged));
  }
}
