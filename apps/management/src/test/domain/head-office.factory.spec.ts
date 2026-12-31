import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, EventType } from '@vending-machines/events';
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
    it('should raise the events of the head office and of its first two machines', () => {
      const atmId = Id.generate();
      const snackMachineId = Id.generate();

      const headOffice = factory.create(atmId, snackMachineId);

      const aggregate = { aggregateId: headOffice.id.value, aggregateType: AggregateType.HeadOffice };
      expect(headOffice.getUncommittedEvents()).toMatchObject([
        { ...aggregate, eventType: EventType.HeadOfficeCreated, payload: {} },
        { ...aggregate, eventType: EventType.AtmAdded, payload: { atmId: atmId.value } },
        { ...aggregate, eventType: EventType.SnackMachineAdded, payload: { snackMachineId: snackMachineId.value } },
      ]);
    });

    it('should return HeadOffice with an id of its own and the given machines', () => {
      const atmId = Id.generate();
      const snackMachineId = Id.generate();

      const headOffice = factory.create(atmId, snackMachineId);

      expect(headOffice.id).not.toEqual(factory.create(atmId, snackMachineId).id);
      expect(headOffice.atmIds).toEqual([atmId]);
      expect(headOffice.snackMachineIds).toEqual([snackMachineId]);
    });

    it('should return HeadOffice expiring 24 hours from now', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-13T12:00:00.000Z'));

      const headOffice = factory.create(Id.generate(), Id.generate());

      expect(headOffice.expiresAt).toEqual(new Date('2026-11-14T12:00:00.000Z'));
    });
  });
});
