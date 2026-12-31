import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, HeadOfficeCreatedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { HeadOfficeFactory } from '../../domain/head-office.factory';

describe('HeadOfficeFactory', () => {
  let factory: HeadOfficeFactory;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [HeadOfficeFactory],
    }).compile();

    factory = module.get<HeadOfficeFactory>(HeadOfficeFactory);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('#create', () => {
    it('should raise exactly one HeadOfficeCreatedEvent for the head office', () => {
      const id = Id.generate();

      const headOffice = factory.create(id);

      const events = headOffice.getUncommittedEvents();
      expect(events).toStrictEqual([expect.any(HeadOfficeCreatedEvent)]);
      expect(events).toMatchObject([{ aggregateId: id.value, aggregateType: AggregateType.HeadOffice, payload: {} }]);
    });

    it('should return HeadOffice with the given id and no machines yet', () => {
      const id = Id.generate();

      const headOffice = factory.create(id);

      expect(headOffice.id).toEqual(id);
      expect(headOffice.atmIds).toEqual([]);
      expect(headOffice.snackMachineIds).toEqual([]);
    });

    it('should return HeadOffice expiring 24 hours from now', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-13T12:00:00.000Z'));

      const headOffice = factory.create(Id.generate());

      expect(headOffice.expiresAt).toEqual(new Date('2026-11-14T12:00:00.000Z'));
    });
  });
});
