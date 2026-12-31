import { cashOnItsWay } from './cash-on-its-way';
import { Resource } from './resource.svelte';

describe('cashOnItsWay', () => {
  it('should say so until the amount changes, and not again when it is the old one later', async () => {
    const get = vi.fn<() => Promise<{ moneyInside: { amount: string } }>>();
    const machine = new Resource('atm-1', get, { moneyInside: { amount: '$1.00' } });
    const answer = cashOnItsWay(machine);
    const texts = [answer()];

    for (const amount of ['$1.00', '¢0', '$1.00']) {
      get.mockResolvedValueOnce({ moneyInside: { amount } });
      await machine.refresh();
      texts.push(answer());
    }

    expect(texts).toStrictEqual(['The cash is on its way', 'The cash is on its way', '', '']);
  });
});
