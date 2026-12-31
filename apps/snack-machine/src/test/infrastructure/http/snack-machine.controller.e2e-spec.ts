import { HttpStatus, INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { DomainExceptionFilterProvider, ValidationProvider } from '@vending-machines/shared/nest';
import Currency from 'currency.js';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReturnMoneyCommand } from '../../../application/commands/return-money.command';
import { GetMoneyInMachineQuery } from '../../../application/queries/get-money-in-machine.query';
import type { GetSnackMachineQuery } from '../../../application/queries/get-snack-machine.query';
import { Slot } from '../../../domain/slot';
import { Snack } from '../../../domain/snack';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackPile } from '../../../domain/snack-pile';
import { SnackMachineController } from '../../../infrastructure/http/snack-machine.controller';

describe('SnackMachineController - e2e', () => {
  const [emptySlotId, sodaSlotId] = [Id.generate(), Id.generate()];
  const snackMachine = new SnackMachine(Id.generate(), [
    new Slot(emptySlotId, 1),
    new Slot(sodaSlotId, 2, new SnackPile(Snack.Soda, 7, new Currency('2.50'))),
  ]);
  snackMachine.number = 57;
  snackMachine.moneyInside = new Money(0, 0, 1, 1, 0, 1);
  snackMachine.moneyInTransaction = new Currency('0.25');
  const snackMachineBody = {
    id: snackMachine.id.value,
    number: 57,
    moneyInside: { amount: '$21.25' },
    moneyInTransaction: { amount: '¢25' },
    slots: [
      {
        id: emptySlotId.value,
        position: 1,
        snackPile: {
          snack: { id: '00000000-0000-7000-8000-000000000000', name: 'None' },
          quantity: 0,
          price: '$0.00',
        },
      },
      {
        id: sodaSlotId.value,
        position: 2,
        snackPile: {
          snack: { id: '01a1d6fc-687d-7c63-b6be-80b041969631', name: 'Soda' },
          quantity: 7,
          price: '$2.50',
        },
      },
    ],
  };
  const moneyInMachine = { moneyInTransaction: new Currency('0.99'), moneyInside: new Currency('1.00') };
  const moneyInMachineBody = { moneyInTransaction: { amount: '¢99' }, moneyInside: { amount: '$1.00' } };
  const queryBusMock = {
    execute: async (query: GetSnackMachineQuery | GetMoneyInMachineQuery) =>
      query instanceof GetMoneyInMachineQuery ? moneyInMachine : snackMachine,
  };
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>().mockResolvedValue(Money.Quarter) };
  const testEndpoint = (id: string) => `/snack-machine/${id}`;

  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [SnackMachineController],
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

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('GET /:id', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .get(`${testEndpoint(Id.generate().value)}`)
        .expect(HttpStatus.OK)
        .expect(snackMachineBody);
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .get(`${testEndpoint('not-valid-uuid')}`)
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('POST /:id/insert-money', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [1, 0, 0, 0, 0, 0] })
        .expect(HttpStatus.OK)
        .expect(snackMachineBody);
    });

    it('should return 400 BAD REQUEST when payload is not an array', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: 'not an array' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is an array with <6 elements', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [0, 0, 0, 0, 1] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is an array with >6 elements', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [0, 0, 0, 0, 0, 0, 1] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is not an array of integers', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: ['abc', 'abc', 'abc', 'abc', 'abc', '1'] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is an array of non-integer numbers', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [0.5, 0, 0, 0, 0, 0] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is not an array of 0 and 1 integers', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [-1, 0, 0, 0, 0, 2] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint('not-valid-uuid')}/insert-money`)
        .send({ money: [1, 0, 0, 0, 0, 0] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('POST /:id/buy-snack', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/buy-snack`)
        .send({ position: 1 })
        .expect(HttpStatus.OK)
        .expect({ ...snackMachineBody, moneyReturned: { amount: '¢25' } });
    });

    it('should return 400 BAD REQUEST when payload is not an integer', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/buy-snack`)
        .send({ position: 'not an integer' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is a non-integer number', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/buy-snack`)
        .send({ position: 1.5 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is below 1', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/buy-snack`)
        .send({ position: 0 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is not an integer between 1 and 3', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/buy-snack`)
        .send({ position: 4 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint('not-valid-uuid')}/buy-snack`)
        .send({ position: 1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('POST /:id/return-money', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .post(`${testEndpoint(Id.generate().value)}/return-money`)
        .expect(HttpStatus.OK)
        .expect({ ...snackMachineBody, moneyReturned: { amount: '¢25' } });
    });

    it('should lowercase an uppercase id', async () => {
      const id = Id.generate();

      await request(app.getHttpServer())
        .post(`${testEndpoint(id.value.toUpperCase())}/return-money`)
        .expect(HttpStatus.OK);

      expect(commandBusMock.execute).toHaveBeenCalledWith(new ReturnMoneyCommand(id));
    });

    it('should return 400 BAD REQUEST when id is the nil uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint('00000000-0000-0000-0000-000000000000')}/return-money`)
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(`${testEndpoint('not-valid-uuid')}/return-money`)
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('GET /:id/money-in-machine', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .get(`${testEndpoint(Id.generate().value)}/money-in-machine`)
        .expect(HttpStatus.OK)
        .expect(moneyInMachineBody);
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .get(`${testEndpoint('not-valid-uuid')}/money-in-machine`)
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('PATCH /:id/load-snacks', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 1, quantity: 1 })
        .expect(HttpStatus.OK)
        .expect(snackMachineBody);
    });

    it('should return 400 BAD REQUEST when position is not a integer', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 'not an integer', quantity: 1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when position is a non-integer number', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 1.1, quantity: 1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when position is below 1', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 0, quantity: 1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when position is above 3', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 4, quantity: 1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when quantity is not a integer', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 1, quantity: 'not an integer' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when quantity is a non-integer number', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 1, quantity: 1.1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when quantity is below 1', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 1, quantity: 0 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when quantity is above 20', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint(Id.generate().value)}/load-snacks`)
        .send({ position: 1, quantity: 21 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${testEndpoint('not-valid-uuid')}/load-snacks`)
        .send({ position: 1, quantity: 1 })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });
});
