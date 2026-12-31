import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { GetAtmHandler } from '../../../application/queries/get-atm.handler';
import { GetAtmQuery } from '../../../application/queries/get-atm.query';
import { Atm } from '../../../domain/atm';
import { AtmRepository } from '../../../domain/atm.repository';

describe('GetAtmHandler', () => {
  const atm = new Atm(Id.generate(), 1);
  const repositoryMock = { findOne: vi.fn<AtmRepository['findOne']>(async () => atm) };
  let handler: GetAtmHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GetAtmHandler, { provide: AtmRepository, useValue: repositoryMock }],
    }).compile();

    handler = module.get<GetAtmHandler>(GetAtmHandler);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#execute', () => {
    it('should call AtmRepository.findOne with correct id', async () => {
      const id = atm.id;

      await handler.execute(new GetAtmQuery(id));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id);
    });

    it('should throw EntityNotFoundException if Atm not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = atm.id;

      await expect(handler.execute(new GetAtmQuery(id))).rejects.toThrow(EntityNotFoundException);
    });

    it('should return the atm it found', async () => {
      await expect(handler.execute(new GetAtmQuery(atm.id))).resolves.toBe(atm);
    });
  });
});
