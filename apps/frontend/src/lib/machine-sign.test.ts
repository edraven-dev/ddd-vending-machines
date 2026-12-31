import { machineSign } from './machine-sign';

describe('machineSign', () => {
  it('should name a machine after the end of its id', () => {
    expect(machineSign('ATM', '01a2bdf7-17cb-7791-b6e7-54c0be8f44ab')).toBe('ATM 44AB');
  });
});
