import { isHttpError, isRedirect } from '@sveltejs/kit';
import { saveSession, type Session } from '../../lib/session';
import type { PageLoadEvent } from './$types';
import { load } from './+page';

const loadEvent = (fetch: PageLoadEvent['fetch']): PageLoadEvent => ({
  data: null,
  depends: vi.fn<PageLoadEvent['depends']>(),
  fetch,
  params: {},
  parent: () => Promise.resolve({}),
  route: { id: '/atm' },
  setHeaders: vi.fn<PageLoadEvent['setHeaders']>(),
  tracing: { enabled: false } as PageLoadEvent['tracing'],
  untrack: (fn) => fn(),
  url: new URL('http://localhost/atm'),
});

describe('atm page load', () => {
  const session: Session = {
    headOfficeId: 'head-office-1',
    atmId: 'atm-1',
    snackMachineId: 'snack-machine-1',
    expiresAt: '2026-11-14T08:00:00.000Z',
  };
  const atm = { id: 'atm-1' };

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-13T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return the atm of the stored session', async () => {
    saveSession(session);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(atm));

    await expect(load(loadEvent(fetchMock))).resolves.toStrictEqual({ atm });
    expect(fetchMock.mock.calls).toStrictEqual([['/api/atm/atm-1']]);
  });

  it('should redirect home when no session is stored', async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const thrown = await load(loadEvent(fetchMock)).catch((caught: unknown) => caught);

    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({ status: 307, location: '/' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should redirect home when the stored session has expired', async () => {
    saveSession({ ...session, expiresAt: '2026-11-13T12:00:00.000Z' });
    const fetchMock = vi.fn<typeof fetch>();

    const thrown = await load(loadEvent(fetchMock)).catch((caught: unknown) => caught);

    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({ status: 307, location: '/' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should redirect home when the atm is gone', async () => {
    saveSession(session);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 404 }));

    const thrown = await load(loadEvent(fetchMock)).catch((caught: unknown) => caught);

    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({ status: 307, location: '/' });
    expect(fetchMock.mock.calls).toStrictEqual([['/api/atm/atm-1']]);
  });

  it('should fail with the status of a failed atm lookup', async () => {
    saveSession(session);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 500 }));

    const thrown = await load(loadEvent(fetchMock)).catch((caught: unknown) => caught);

    expect(isHttpError(thrown, 500)).toBe(true);
  });
});
