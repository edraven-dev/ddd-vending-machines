import { Injectable, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '../lib/logger.module';

@Injectable()
class FirstService {
  constructor(readonly logger: Logger) {}
}

@Injectable()
class SecondService {
  constructor(readonly logger: Logger) {}
}

describe('LoggerModule', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should give each class a logger with the name of the class as its scope', async () => {
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [FirstService, SecondService],
    }).compile();
    const log = vi.spyOn(Logger, 'log');

    module.get(FirstService).logger.log('one');
    module.get(SecondService).logger.log('two');

    expect(log.mock.calls).toStrictEqual([
      ['one', 'FirstService'],
      ['two', 'SecondService'],
    ]);
  });

  it('should give a logger without a scope to a class that a factory builds', async () => {
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        { provide: FirstService, inject: [Logger], useFactory: (logger: Logger) => new FirstService(logger) },
      ],
    }).compile();
    const log = vi.spyOn(Logger, 'log');

    module.get(FirstService).logger.log('one');

    expect(log.mock.calls).toStrictEqual([['one']]);
  });
});
