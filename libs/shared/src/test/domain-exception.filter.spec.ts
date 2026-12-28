import { Controller, Get, HttpStatus, type INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { EntityAlreadyExistsException } from '../lib/application/entity-already-exists.exception';
import { EntityNotFoundException } from '../lib/application/entity-not-found.exception';
import { InvalidOperationException } from '../lib/invalid-operation.exception';
import { DomainExceptionFilterProvider } from '../lib/nest/utils';

const useCase = vi.fn<() => void>();

@Controller()
class TestController {
  @Get()
  get() {
    useCase();
  }
}

@Module({ controllers: [TestController], providers: [DomainExceptionFilterProvider] })
class TestModule {}

describe('DomainExceptionFilter', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
  });

  const requestThatFailsWith = async (exception: Error) => {
    useCase.mockImplementationOnce(() => {
      throw exception;
    });
    const response = await fetch(await app.getUrl());

    return { status: response.status, body: await response.json() };
  };

  it('should respond with the default 400 BAD REQUEST body over HTTP', async () => {
    const exception = new InvalidOperationException('Cannot unload money during transaction');

    await expect(requestThatFailsWith(exception)).resolves.toEqual({
      status: HttpStatus.BAD_REQUEST,
      body: { statusCode: HttpStatus.BAD_REQUEST, message: exception.message, error: 'Bad Request' },
    });
  });

  it('should respond with the default 404 NOT FOUND body over HTTP', async () => {
    const exception = new EntityNotFoundException('Snack machine not found');

    await expect(requestThatFailsWith(exception)).resolves.toEqual({
      status: HttpStatus.NOT_FOUND,
      body: { statusCode: HttpStatus.NOT_FOUND, message: exception.message, error: 'Not Found' },
    });
  });

  it('should respond with the default 409 CONFLICT body over HTTP', async () => {
    const exception = new EntityAlreadyExistsException('Atm already exists');

    await expect(requestThatFailsWith(exception)).resolves.toEqual({
      status: HttpStatus.CONFLICT,
      body: { statusCode: HttpStatus.CONFLICT, message: exception.message, error: 'Conflict' },
    });
  });
});

describe.each([
  { name: 'InvalidOperationException', Exception: InvalidOperationException },
  { name: 'EntityNotFoundException', Exception: EntityNotFoundException },
  { name: 'EntityAlreadyExistsException', Exception: EntityAlreadyExistsException },
])('$name', ({ name, Exception }) => {
  it('should be an Error named after its class', () => {
    const error = new Exception('Not enough change');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(Exception);
    expect(error.name).toBe(name);
    expect(error.message).toBe('Not enough change');
  });
});
