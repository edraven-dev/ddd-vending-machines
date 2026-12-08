import { HttpStatus, INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import {
  HttpExceptionFilterProvider,
  Id,
  InvalidOperationExceptionFilterProvider,
  ValidationProvider,
} from '@vending-machines/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReturnMoneyCommand } from '../../../app/snack-machine/commands/impl/return-money.command';
import { SnackMachineController } from '../../../app/snack-machine/snack-machine.controller';

describe('SnackMachineController - e2e', () => {
  const queryBusMock = { execute: () => ({ moneyInTransaction: '$1.00', moneyInside: '$1.00' }) };
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>() };
  const testEndpoint = (id: string) => `/snack-machine/${id}`;

  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [SnackMachineController],
      providers: [
        ValidationProvider,
        InvalidOperationExceptionFilterProvider,
        HttpExceptionFilterProvider,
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
        .expect(queryBusMock.execute());
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .get(`${testEndpoint('not-valid-uuid')}`)
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('PUT /:id/insert-money', () => {
    it('should return 200 OK', () => {
      return request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [1, 0, 0, 0, 0, 0] })
        .expect(HttpStatus.OK)
        .expect(queryBusMock.execute());
    });

    it('should return 400 BAD REQUEST when payload is not an array', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: 'not an array' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is an array with <6 elements', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [0, 0, 0, 0, 1] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is an array with >6 elements', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [0, 0, 0, 0, 0, 0, 1] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is not an array of integers', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: ['abc', 'abc', 'abc', 'abc', 'abc', '1'] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is an array of non-integer numbers', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [0.5, 0, 0, 0, 0, 0] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when payload is not an array of 0 and 1 integers', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint(Id.generate().value)}/insert-money`)
        .send({ money: [-1, 0, 0, 0, 0, 2] })
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .put(`${testEndpoint('not-valid-uuid')}/insert-money`)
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
        .expect(queryBusMock.execute());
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
        .expect(queryBusMock.execute());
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
        .expect(queryBusMock.execute());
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
        .expect(queryBusMock.execute());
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
