import { cashOnItsWay } from './cash-on-its-way';

describe('cashOnItsWay', () => {
  it('should say so until the amount changes, and not again when it is the old one later', () => {
    let amount = '$1.00';
    const answer = cashOnItsWay(() => amount);

    const texts = ['$1.00', '$2.00', '$1.00'].map((now) => {
      amount = now;
      return answer();
    });

    expect(texts).toStrictEqual(['The cash is on its way', '', '']);
  });
});
