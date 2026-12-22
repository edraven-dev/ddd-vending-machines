import { toast } from '@zerodevx/svelte-toast';
import axios from 'axios';
import { mount, unmount } from 'svelte';
import Management from './management.svelte';

const headOffice = (cash: string) => ({
  id: 'head-office-1',
  atmIds: ['atm-1'],
  snackMachineIds: ['snack-machine-1'],
  balance: { amount: '¢0' },
  cash: { amount: cash },
});

describe('management', () => {
  let page: Record<string, unknown>;

  const button = (name: string): HTMLButtonElement => {
    const found = [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === name);
    if (!found) {
      throw new Error(`There is no "${name}" button`);
    }
    return found;
  };

  beforeEach(() => {
    vi.spyOn(toast, 'push').mockReturnValue(1);
    page = mount(Management, { target: document.body, props: { headOffice: headOffice('$264.60') } });
  });

  afterEach(async () => {
    await unmount(page);
    vi.restoreAllMocks();
  });

  it.each([
    { machine: 'ATM 1', move: 'Load cash', data: { moneyInside: { amount: '$5.00' } } },
    { machine: 'Snack Machine 1', move: 'Unload cash', data: { moneyInside: { amount: '$5.00' }, slots: [] } },
  ])('should show the error and load the amounts again when "$move" fails', async ({ machine, move, data }) => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ data });
    button(machine).click();
    await vi.waitFor(() => button(move));
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('Service Unavailable'));
    get.mockImplementation(async (url) => ({
      data: url.startsWith('/management') ? headOffice('¢0') : { ...data, moneyInside: { amount: '$9.00' } },
    }));

    button(move).click();

    await vi.waitFor(() => expect(document.body.textContent).toContain('$9.00'));
    expect(document.body.textContent).not.toContain('$264.60');
    expect(toast.push).toHaveBeenCalledExactlyOnceWith('Service Unavailable', expect.anything());
  });
});
