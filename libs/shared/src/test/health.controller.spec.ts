import { type Connection, MikroORM } from '@mikro-orm/core';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from '../lib/health/health.controller';
import { HealthModule } from '../lib/health/health.module';
import type { ReadinessIndicator } from '../lib/health/readiness-indicator';

const isFakeUp = vi.fn<() => boolean>(() => true);

@Injectable()
class FakeHealthIndicator implements ReadinessIndicator {
  constructor(private readonly healthIndicatorService: HealthIndicatorService) {}

  isHealthy() {
    const indicator = this.healthIndicatorService.check('fake');
    return isFakeUp() ? indicator.up() : indicator.down('Fake is down');
  }
}

describe('HealthController', () => {
  const isConnected = vi.fn<Connection['isConnected']>(async () => true);
  let module: TestingModule;
  let controller: HealthController;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [HealthModule.forRoot([FakeHealthIndicator])],
      providers: [{ provide: MikroORM, useValue: { em: { getConnection: () => ({ isConnected }) } } }],
    }).compile();
    await module.init();

    controller = module.get<HealthController>(HealthController);
  });

  afterAll(async () => {
    await module.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('#live', () => {
    it('should be ok without checking any dependency', async () => {
      await expect(controller.live()).resolves.toEqual({ status: 'ok', info: {}, error: {}, details: {} });

      expect(isConnected).not.toHaveBeenCalled();
    });
  });

  describe('#ready', () => {
    it('should be ok when the database and every readiness indicator are up', async () => {
      const details = { database: { status: 'up', responseTime: expect.any(Number) }, fake: { status: 'up' } };

      await expect(controller.ready()).resolves.toEqual({ status: 'ok', info: details, error: {}, details });
    });

    it('should fail with SERVICE UNAVAILABLE when the database is down', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      isConnected.mockResolvedValueOnce(false);
      const database = { status: 'down', message: 'Not connected to database', responseTime: expect.any(Number) };
      const fake = { status: 'up' };

      await expect(controller.ready()).rejects.toEqual(
        new ServiceUnavailableException({
          status: 'error',
          info: { fake },
          error: { database },
          details: { database, fake },
        }),
      );
    });

    it('should fail with SERVICE UNAVAILABLE when a readiness indicator is down', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      isFakeUp.mockReturnValueOnce(false);
      const database = { status: 'up', responseTime: expect.any(Number) };
      const fake = { status: 'down', message: 'Fake is down' };

      await expect(controller.ready()).rejects.toEqual(
        new ServiceUnavailableException({
          status: 'error',
          info: { database },
          error: { fake },
          details: { database, fake },
        }),
      );
    });
  });
});

describe('HealthController without readiness indicators', () => {
  const isConnected = vi.fn<Connection['isConnected']>(async () => true);
  let module: TestingModule;
  let controller: HealthController;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [HealthModule.forRoot([])],
      providers: [{ provide: MikroORM, useValue: { em: { getConnection: () => ({ isConnected }) } } }],
    }).compile();
    await module.init();

    controller = module.get<HealthController>(HealthController);
  });

  afterAll(async () => {
    await module.close();
  });

  it('should be ready with only the database checked', async () => {
    const details = { database: { status: 'up', responseTime: expect.any(Number) } };

    await expect(controller.ready()).resolves.toEqual({ status: 'ok', info: details, error: {}, details });
  });
});
