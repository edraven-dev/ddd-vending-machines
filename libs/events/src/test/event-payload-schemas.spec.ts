import * as eventDeclarations from '../event-declarations';
import { EventType } from '../lib/event-type';

interface Samples {
  valid: unknown[];
  invalid: unknown[];
}

const money = [1, 0, 2, 0, 0, 1];
const badMoney = [[1, 0, 0, 0, 0], [1, 0, 0, 0, 0, -1], [1, 0, 0, 0, 0, 0.5], '100'];
const emptyPayload: Samples = { valid: [{}, { unexpected: true }], invalid: [null, 'payload', []] };
const moneyPayload = (field: string): Samples => ({
  valid: [{ [field]: money }],
  invalid: [{}, ...badMoney.map((value) => ({ [field]: value }))],
});
const snack = {
  slotPosition: 1,
  snackPileQuantity: 9,
  snackId: '01a1d6fc-6819-7407-848a-bfb5746ee9b8',
  snackPrice: '5.00',
};
const snackPayload: Samples = {
  valid: [snack, { ...snack, snackPrice: '1,000.00' }, { ...snack, snackPileQuantity: 0 }],
  invalid: [
    { ...snack, slotPosition: 0 },
    { ...snack, slotPosition: 1.5 },
    { ...snack, snackPileQuantity: -1 },
    { ...snack, snackId: 'chocolate' },
    { ...snack, snackId: snack.snackId.toUpperCase() },
    { ...snack, snackPrice: '5' },
    { ...snack, snackPrice: '1000,00' },
    { slotPosition: 1, snackPileQuantity: 9, snackPrice: '5.00' },
    { slotPosition: 1, snackPileQuantity: 9, snackId: snack.snackId },
  ],
};

const amountPayload: Samples = {
  valid: [{ delta: '0.01' }, { delta: '-1.50' }, { delta: '1234.00' }],
  invalid: [{}, { delta: 0.01 }, { delta: '0.1' }, { delta: '1,000.00' }, { delta: 'lots' }],
};
const idPayload = (field: string): Samples => ({
  valid: [{ [field]: snack.snackId }],
  invalid: [{}, { [field]: 'chocolate' }, { [field]: snack.snackId.toUpperCase() }],
});

const cashMovePayload: Samples = {
  valid: [{ cashMoveId: snack.snackId, machineId: snack.snackId }],
  invalid: [{ cashMoveId: snack.snackId }, { machineId: snack.snackId }, { cashMoveId: 'load', machineId: 'atm' }],
};

const samples: Record<EventType, Samples> = {
  [EventType.AtmCreated]: emptyPayload,
  [EventType.AtmDeleted]: emptyPayload,
  [EventType.MoneyTaken]: {
    valid: [{ takenMoney: money, fee: '0.01' }],
    invalid: [
      { takenMoney: money },
      { fee: '0.01' },
      { takenMoney: money, fee: 0.01 },
      { takenMoney: '100', fee: '0.01' },
    ],
  },
  [EventType.AtmAdded]: idPayload('atmId'),
  [EventType.CashMoveEnded]: cashMovePayload,
  [EventType.CashMoveStarted]: cashMovePayload,
  [EventType.HeadOfficeBalanceChanged]: amountPayload,
  [EventType.HeadOfficeCreated]: emptyPayload,
  [EventType.HeadOfficeDeleted]: emptyPayload,
  [EventType.SnackMachineAdded]: idPayload('snackMachineId'),
  [EventType.MoneyLoaded]: moneyPayload('loadedMoney'),
  [EventType.MoneyUnloaded]: moneyPayload('unloadedMoney'),
  [EventType.MoneyInserted]: moneyPayload('insertedMoney'),
  [EventType.MoneyReturned]: moneyPayload('returnedMoney'),
  [EventType.SnackBought]: { ...snackPayload, valid: [...snackPayload.valid, { ...snack, snackPrice: null }] },
  [EventType.SnackMachineCreated]: emptyPayload,
  [EventType.SnackMachineDeleted]: emptyPayload,
  [EventType.SnacksLoaded]: { ...snackPayload, invalid: [...snackPayload.invalid, { ...snack, snackPrice: null }] },
};

const eventClasses = Object.values(eventDeclarations);

const schemaOf = (eventType: string) => {
  const eventClass = eventClasses.find((candidate) => candidate.eventType === eventType);
  if (!eventClass) {
    throw new Error(`No event declares ${eventType}`);
  }
  return eventClass.payloadSchema;
};

describe('Event payload schemas', () => {
  it.each(eventClasses.map((eventClass) => [eventClass.name, eventClass] as const))(
    '%s should declare its own event type and payload schema',
    (_name, eventClass) => {
      expect(Object.hasOwn(eventClass, 'eventType')).toBe(true);
      expect(Object.hasOwn(eventClass, 'payloadSchema')).toBe(true);
    },
  );

  describe.each(Object.entries(samples))('%s', (eventType, { valid, invalid }) => {
    it.each(valid)('should accept %j', (payload) => {
      expect(schemaOf(eventType).safeParse(payload).success).toBe(true);
    });

    it.each(invalid)('should refuse %j', (payload) => {
      expect(schemaOf(eventType).safeParse(payload).success).toBe(false);
    });
  });
});
