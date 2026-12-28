import { Controller, Get, Logger, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { LoggerModule } from '@vending-machines/logger';
import { LoggerMiddleware } from '../lib/nest/logger.middleware';

@Controller()
class TestController {
  @Get('hello')
  hello() {
    return 'hello';
  }
}

@Module({ imports: [LoggerModule], controllers: [TestController] })
class TestModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes('{*splat}');
  }
}

describe('LoggerMiddleware', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should log each request with its answer, under its own name', async () => {
    const app = await NestFactory.create(TestModule, { logger: false });
    onTestFinished(() => app.close());
    await app.listen(0, '127.0.0.1');
    const log = vi.spyOn(Logger, 'log');

    await fetch(`${await app.getUrl()}/hello?name=you?`, { headers: { 'user-agent': 'spec' } });
    await vi.waitFor(() => expect(log).toHaveBeenCalled());

    expect(log.mock.calls).toStrictEqual([
      [
        'GET /hello 200',
        {
          'http.request.method': 'GET',
          'url.path': '/hello',
          'url.query': 'name=you?',
          'http.response.status_code': 200,
          'http.response.body.size': 5,
          'user_agent.original': 'spec',
          'client.address': '127.0.0.1',
          durationMs: expect.any(Number),
        },
        'LoggerMiddleware',
      ],
    ]);
  });
});
