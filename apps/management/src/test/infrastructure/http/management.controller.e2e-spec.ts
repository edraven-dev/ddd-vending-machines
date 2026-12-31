import { HttpStatus, INestApplication } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { ValidationProvider } from '@vending-machines/shared/nest';
import Currency from 'currency.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AddAtmCommand } from '../../../application/commands/add-atm.command';
import { AddSnackMachineCommand } from '../../../application/commands/add-snack-machine.command';
import { LoadCashToAtmCommand } from '../../../application/commands/load-cash-to-atm.command';
import { UnloadCashFromSnackMachineCommand } from '../../../application/commands/unload-cash-from-snack-machine.command';
import { CashMoveKind } from '../../../domain/cash-move';
import { HeadOffice } from '../../../domain/head-office';
import { ManagementController } from '../../../infrastructure/http/management.controller';

describe('ManagementController - e2e', () => {
  const [firstAtmId, secondAtmId] = [Id.generate(), Id.generate()];
  const [firstSnackMachineId, secondSnackMachineId] = [Id.generate(), Id.generate()];
  const headOffice = new HeadOffice(
    Id.generate(),
    [firstAtmId, secondAtmId],
    [firstSnackMachineId, secondSnackMachineId],
    new Date('2026-11-14T12:00:00.000Z'),
  );
  headOffice.balance = new Currency('0.05');
  headOffice.cash = new Money(0, 0, 2, 0, 1, 0);
  const headOfficeBody = {
    id: headOffice.id.value,
    balance: { amount: '¢5' },
    cash: { amount: '$5.50' },
    atmIds: [firstAtmId.value, secondAtmId.value],
    snackMachineIds: [firstSnackMachineId.value, secondSnackMachineId.value],
    maxMachines: 10,
    cashOnItsWay: [secondAtmId.value, firstSnackMachineId.value],
  };
  const cashMoves = [
    headOffice.startCashMove(CashMoveKind.LoadToAtm, secondAtmId, Money.Dollar),
    headOffice.startCashMove(CashMoveKind.UnloadFromSnackMachine, firstSnackMachineId, Money.None),
  ];
  const queryBusMock = { execute: async () => ({ headOffice, cashMoves }) };
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>() };
  const testEndpoint = (id: string) => `/management/${id}`;

  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ManagementController],
      providers: [
        ValidationProvider,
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
      return request(app.getHttpServer())
        .get(testEndpoint(Id.generate().value))
        .expect(HttpStatus.OK)
        .expect(headOfficeBody);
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
  });

  describe('POST /', () => {
    it('should return 201 CREATED without a body', () => {
      const { id, atmIds, snackMachineIds, expiresAt } = headOffice;
      commandBusMock.execute.mockResolvedValueOnce(new HeadOffice(id, atmIds, snackMachineIds, expiresAt));

      return request(app.getHttpServer())
        .post(testEndpoint(''))
        .expect(HttpStatus.CREATED)
        .expect({ ...headOfficeBody, balance: { amount: '¢0' }, cash: { amount: '¢0' }, cashOnItsWay: [] });
    });
  });

  describe.each([
    { path: 'add-atm', Command: AddAtmCommand },
    { path: 'add-snack-machine', Command: AddSnackMachineCommand },
  ])('POST /:id/$path', ({ path, Command }) => {
    it('should return 201 CREATED with the id of the new machine', async () => {
      const id = Id.generate();
      const machineId = Id.generate();
      commandBusMock.execute.mockResolvedValueOnce(machineId);

      await request(app.getHttpServer())
        .post(testEndpoint(`${id.value}/${path}`))
        .expect(HttpStatus.CREATED)
        .expect({ id: machineId.value });

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new Command(id)]);
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(testEndpoint(`not-valid-uuid/${path}`))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toEqual(['Invalid UUID']);
    });
  });

  describe('POST /:id/load-cash-to-atm/:atmId', () => {
    it('should return 200 OK with the cash that was moved and pass both ids to LoadCashToAtmCommand', async () => {
      const id = Id.generate();
      const atmId = Id.generate();
      commandBusMock.execute.mockResolvedValueOnce(new Money(0, 0, 2, 0, 1, 0));

      await request(app.getHttpServer())
        .post(testEndpoint(`${id.value}/load-cash-to-atm/${atmId.value}`))
        .expect(HttpStatus.OK)
        .expect({ cashMoved: { amount: '$5.50' } });

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new LoadCashToAtmCommand(id, atmId)]);
    });

    it('should return 202 ACCEPTED when the move goes on in the background', async () => {
      commandBusMock.execute.mockResolvedValueOnce(null);

      await request(app.getHttpServer())
        .post(testEndpoint(`${Id.generate().value}/load-cash-to-atm/${Id.generate().value}`))
        .expect(HttpStatus.ACCEPTED)
        .expect({ cashMoved: null });
    });

    it('should lowercase uppercase ids', async () => {
      const id = Id.generate();
      const atmId = Id.generate();
      commandBusMock.execute.mockResolvedValueOnce(Money.None);

      await request(app.getHttpServer())
        .post(testEndpoint(`${id.value.toUpperCase()}/load-cash-to-atm/${atmId.value.toUpperCase()}`))
        .expect(HttpStatus.OK);

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new LoadCashToAtmCommand(id, atmId)]);
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(testEndpoint(`not-valid-uuid/load-cash-to-atm/${Id.generate().value}`))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when atmId is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(testEndpoint(`${Id.generate().value}/load-cash-to-atm/not-valid-uuid`))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });

  describe('POST /:id/unload-cash-from-snack-machine/:snackMachineId', () => {
    it('should return 200 OK with the cash that was moved and pass both ids to UnloadCashFromSnackMachineCommand', async () => {
      const id = Id.generate();
      const snackMachineId = Id.generate();
      commandBusMock.execute.mockResolvedValueOnce(new Money(0, 0, 2, 0, 1, 0));

      await request(app.getHttpServer())
        .post(testEndpoint(`${id.value}/unload-cash-from-snack-machine/${snackMachineId.value}`))
        .expect(HttpStatus.OK)
        .expect({ cashMoved: { amount: '$5.50' } });

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([
        new UnloadCashFromSnackMachineCommand(id, snackMachineId),
      ]);
    });

    it('should return 202 ACCEPTED when the move goes on in the background', async () => {
      commandBusMock.execute.mockResolvedValueOnce(null);

      await request(app.getHttpServer())
        .post(testEndpoint(`${Id.generate().value}/unload-cash-from-snack-machine/${Id.generate().value}`))
        .expect(HttpStatus.ACCEPTED)
        .expect({ cashMoved: null });
    });

    it('should return 400 BAD REQUEST when id is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(testEndpoint(`not-valid-uuid/unload-cash-from-snack-machine/${Id.generate().value}`))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });

    it('should return 400 BAD REQUEST when snackMachineId is not a valid uuid', async () => {
      const response = await request(app.getHttpServer())
        .post(testEndpoint(`${Id.generate().value}/unload-cash-from-snack-machine/not-valid-uuid`))
        .expect(HttpStatus.BAD_REQUEST);

      expect(response.body.message).toMatchSnapshot();
    });
  });
});
