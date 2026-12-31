import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { GetHeadOfficeHandler } from '../../../application/queries/get-head-office.handler';
import { GetHeadOfficeQuery } from '../../../application/queries/get-head-office.query';
import { CashMoveKind } from '../../../domain/cash-move';
import { CashMoveRepository } from '../../../domain/cash-move.repository';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('GetHeadOfficeHandler', () => {
  const headOffice = new HeadOffice(Id.generate(), [], [], new Date(Date.now() + 60_000));
  const cashMoves = [headOffice.startCashMove(CashMoveKind.LoadToAtm, Id.generate(), Money.Dollar)];
  const repository = { findOne: vi.fn<HeadOfficeRepository['findOne']>(async () => headOffice) };
  const cashMoveRepository = {
    findByHeadOffice: vi.fn<CashMoveRepository['findByHeadOffice']>(async () => cashMoves),
  };
  let handler: GetHeadOfficeHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GetHeadOfficeHandler,
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: CashMoveRepository, useValue: cashMoveRepository },
      ],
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

    it('should throw EntityNotFoundException if HeadOffice has expired', async () => {
      const expired = new HeadOffice(Id.generate(), [], [], new Date());
      repository.findOne.mockResolvedValueOnce(expired);

      await expect(handler.execute(new GetHeadOfficeQuery(expired.id))).rejects.toThrow(EntityNotFoundException);
    });

    it('should return the head office and its cash moves', async () => {
      const found = await handler.execute(new GetHeadOfficeQuery(headOffice.id));

      expect(found.headOffice).toBe(headOffice);
      expect(found.cashMoves).toBe(cashMoves);
      expect(cashMoveRepository.findByHeadOffice.mock.lastCall).toStrictEqual([headOffice.id]);
    });
  });
});
