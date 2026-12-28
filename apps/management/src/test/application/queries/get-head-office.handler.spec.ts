import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { GetHeadOfficeHandler } from '../../../application/queries/get-head-office.handler';
import { GetHeadOfficeQuery } from '../../../application/queries/get-head-office.query';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('GetHeadOfficeHandler', () => {
  const headOffice = new HeadOffice(Id.generate(), [], [], new Date('2026-11-14T12:00:00.000Z'));
  const repository = { findOne: vi.fn<HeadOfficeRepository['findOne']>(async () => headOffice) };
  let handler: GetHeadOfficeHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GetHeadOfficeHandler, { provide: HeadOfficeRepository, useValue: repository }],
    }).compile();

    handler = module.get<GetHeadOfficeHandler>(GetHeadOfficeHandler);
  });

  describe('#execute', () => {
    it('should call HeadOfficeRepository.findOne', async () => {
      const id = headOffice.id;

      await handler.execute(new GetHeadOfficeQuery(id));

      expect(repository.findOne).toHaveBeenCalledWith(id);
    });

    it('should throw EntityNotFoundException if HeadOffice not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);
      const id = headOffice.id;

      await expect(handler.execute(new GetHeadOfficeQuery(id))).rejects.toThrow(EntityNotFoundException);
    });

    it('should return the head office it found', async () => {
      await expect(handler.execute(new GetHeadOfficeQuery(headOffice.id))).resolves.toBe(headOffice);
    });
  });
});
