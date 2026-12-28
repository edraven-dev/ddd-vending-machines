import { ArgumentsHost, HttpServer, HttpStatus } from '@nestjs/common';
import { InvalidOperationException } from '../lib/invalid-operation.exception';
import { InvalidOperationExceptionFilter } from '../lib/nest/invalid-operation-exception.filter';

describe('InvalidOperationExceptionFilter', () => {
  const exception = new InvalidOperationException('Cannot unload money during transaction');

  it('should respond with the default 400 BAD REQUEST body over HTTP', () => {
    const reply = vi.fn<HttpServer['reply']>();
    const response = {};
    const applicationRef = { reply, isHeadersSent: () => false };
    const host = { getType: () => 'http', getArgByIndex: () => response };

    new InvalidOperationExceptionFilter(applicationRef as unknown as HttpServer).catch(
      exception,
      host as unknown as ArgumentsHost,
    );

    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: HttpStatus.BAD_REQUEST, message: exception.message, error: 'Bad Request' },
      HttpStatus.BAD_REQUEST,
    );
  });
});

describe('InvalidOperationException', () => {
  it('should be an Error named after its class', () => {
    const error = new InvalidOperationException('Not enough change');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(InvalidOperationException);
    expect(error.name).toBe('InvalidOperationException');
    expect(error.message).toBe('Not enough change');
  });
});
