import { lost, refuse } from '../test/support';
import * as api from './api';

describe('api', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each<[string, (fetch: api.Fetch) => Promise<unknown>]>([
    ['management/1', (fetch) => api.getHeadOffice(fetch, '1')],
    ['atm/1', (fetch) => api.getAtm(fetch, '1')],
    ['snack-machine/1', (fetch) => api.getSnackMachine(fetch, '1')],
  ])('should never load %s from the cache and give up after 10 s', async (path, call) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchMock = vi.fn<api.Fetch>().mockResolvedValue(Response.json({ id: '1' }));

    await expect(call(fetchMock)).resolves.toStrictEqual({ id: '1' });

    expect(fetchMock.mock.calls).toStrictEqual([
      [`/api/${path}`, { cache: 'no-store', signal: timeout.mock.results[0].value }],
    ]);
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it.each<[string, string, (fetch: api.Fetch) => Promise<unknown>, object?]>([
    ['POST', 'management', (fetch) => api.createHeadOffice(fetch)],
    ['POST', 'management/1/add-atm', (fetch) => api.addAtm(fetch, '1')],
    ['POST', 'management/1/add-snack-machine', (fetch) => api.addSnackMachine(fetch, '1')],
    ['POST', 'management/1/load-cash-to-atm/2', (fetch) => api.loadCashToAtm(fetch, '1', '2')],
    [
      'POST',
      'management/1/unload-cash-from-snack-machine/2',
      (fetch) => api.unloadCashFromSnackMachine(fetch, '1', '2'),
    ],
    ['POST', 'atm/1/take-money', (fetch) => api.takeMoney(fetch, '1', '20.00'), { amount: '20.00' }],
    [
      'POST',
      'snack-machine/1/insert-money',
      (fetch) => api.insertMoney(fetch, '1', [0, 0, 0, 1, 0, 0]),
      { money: [0, 0, 0, 1, 0, 0] },
    ],
    ['POST', 'snack-machine/1/buy-snack', (fetch) => api.buySnack(fetch, '1', 3), { position: 3 }],
    ['POST', 'snack-machine/1/return-money', (fetch) => api.returnMoney(fetch, '1')],
    [
      'PATCH',
      'snack-machine/1/load-snacks',
      (fetch) => api.loadSnacks(fetch, '1', 3, 10),
      { position: 3, quantity: 10 },
    ],
  ])('should %s %s without a time limit', async (method, path, call, body) => {
    const fetchMock = vi.fn<api.Fetch>().mockResolvedValue(Response.json({ id: '1' }));

    await expect(call(fetchMock)).resolves.toStrictEqual({ id: '1' });

    expect(fetchMock.mock.calls).toStrictEqual([
      [`/api/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }],
    ]);
  });

  it('should accept an answer without a body', async () => {
    const fetchMock = vi.fn<api.Fetch>().mockResolvedValue(new Response(null, { status: 204 }));

    await expect(api.takeMoney(fetchMock, '1', '20.00')).resolves.toBeUndefined();
  });

  it.each([
    ['the message of the answer', refuse(400, 'Not enough money'), 400, 'Not enough money'],
    [
      'all validation messages of the answer',
      refuse(400, ['amount: Invalid currency', 'id: Invalid UUID']),
      400,
      'amount: Invalid currency, id: Invalid UUID',
    ],
    [
      'the status when the answer has no message',
      new Response('<html>Bad Gateway</html>', { status: 502 }),
      502,
      'The server answered with status 502',
    ],
  ])('should fail with %s', async (_description, response, status, message) => {
    const fetchMock = vi.fn<api.Fetch>().mockResolvedValue(response);

    await expect(api.getAtm(fetchMock, '1')).rejects.toMatchObject({ status, body: { message } });
  });

  it('should fail with 503 when the server cannot be reached', async () => {
    const fetchMock = vi.fn<api.Fetch>().mockRejectedValue(lost);

    await expect(api.getAtm(fetchMock, '1')).rejects.toMatchObject({
      status: 503,
      body: { message: 'The server cannot be reached' },
    });
  });
});
