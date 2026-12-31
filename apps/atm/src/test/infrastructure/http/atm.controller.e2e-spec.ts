import { HttpStatus, INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { DomainExceptionFilterProvider, ValidationProvider } from '@vending-machines/shared/nest';
import Currency from 'currency.js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GetAtmQuery } from '../../../application/queries/get-atm.query';
import { Atm } from '../../../domain/atm';
import { AtmController } from '../../../infrastructure/http/atm.controller';

describe('AtmController - e2e', () => {
  const atm = new Atm(Id.generate());
  atm.number = 57;
  atm.moneyInside = new Money(0, 0, 1, 2, 0, 0);
  atm.moneyCharged = new Currency('0.75');
  const atmBody = { id: atm.id.value, number: 57, moneyInside: { amount: '$2.25' }, moneyCharged: { amount: '¢75' } };
  const queryBusMock = { execute: vi.fn<() => Promise<Atm>>(async () => atm) };
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>() };
  const testEndpoint = (id: string) => `/atm/${id}`;

  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AtmController],
      providers: [
        ValidationProvider,
        DomainExceptionFilterProvider,
        { provide: QueryBus, useValue: queryBusMock },
        { provide: CommandBus, useValue: commandBusMock },
      ],
    }).compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /:id', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer()).get(testEndpoint(Id.generate().value)).expect(HttpStatus.OK).expect(atmBody);
    });

    it('should lowercase an uppercase id', async () => {
      const id = Id.generate();

      await request(app.getHttpServer()).get(testEndpoint(id.value.toUpperCase())).expect(HttpStatus.OK);

      expect(queryBusMock.execute).toHaveBeenCalledWith(new GetAtmQuery(id));
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .get(testEndpoint('not-valid-uuid'))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is the nil uuid', async () => {
      const response = await request(app.getHttpServer())
        .get(testEndpoint('00000000-0000-0000-0000-000000000000'))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is not a UUID v7', async () => {
      const response = await request(app.getHttpServer())
        .get(testEndpoint(randomUUID()))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toEqual(['Invalid UUID']);
    });
  });

  describe('POST /:id/take-money', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/take-money`)
        .send({ amount: '20' })
        .expect(HttpStatus.OK)
        .expect(atmBody);
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint('not-valid-uuid')}/take-money`)
        .send({ amount: '20' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is not a valid currency', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/take-money`)
        .send({ amount: '20.001' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST with the reason when the domain rejects the operation', async () => {
      commandBusMock.execute.mockRejectedValueOnce(new InvalidOperationException('Not enough money'));

      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/take-money`)
        .send({ amount: '20' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body).toStrictEqual({ statusCode: 400, message: 'Not enough money', error: 'Bad Request' });
    });

    it('should return 404 NOT FOUND when the ATM does not exist', async () => {
      commandBusMock.execute.mockRejectedValueOnce(new EntityNotFoundException('Atm not found'));

      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/take-money`)
        .send({ amount: '20' })
        .expect(HttpStatus.NOT_FOUND);

      expect(response.body).toStrictEqual({ statusCode: 404, message: 'Atm not found', error: 'Not Found' });
    });
  });
});
