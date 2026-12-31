import { refuse, sent, serve } from '../test/support';
import { openHeadOffice } from './head-office';

describe('openHeadOffice', () => {
  const headOffice = (id: string) => ({ id });

  afterEach(() => {
    localStorage.clear();
  });

  it('should create a head office on the first visit and remember it', async () => {
    const fetchMock = serve({ 'POST /api/management': headOffice('head-office-2') });

    await expect(openHeadOffice(fetchMock)).resolves.toStrictEqual(headOffice('head-office-2'));

    expect(localStorage.getItem('headOfficeId')).toBe('head-office-2');
  });

  it('should not remember a head office that could not be created', async () => {
    const fetchMock = serve({ 'POST /api/management': refuse(503, 'Service Unavailable') });

    await expect(openHeadOffice(fetchMock)).rejects.toMatchObject({ status: 503 });

    expect(localStorage.getItem('headOfficeId')).toBeNull();
  });

  it('should load the head office on the next visit', async () => {
    localStorage.setItem('headOfficeId', 'head-office-1');
    const fetchMock = serve({ 'GET /api/management/head-office-1': headOffice('head-office-1') });

    await expect(openHeadOffice(fetchMock)).resolves.toStrictEqual(headOffice('head-office-1'));

    expect(sent(fetchMock)).toStrictEqual([]);
  });

  it('should create another head office when the old one is gone', async () => {
    localStorage.setItem('headOfficeId', 'head-office-1');
    const fetchMock = serve({
      'GET /api/management/head-office-1': refuse(404, 'Not found'),
      'POST /api/management': headOffice('head-office-2'),
    });

    await expect(openHeadOffice(fetchMock)).resolves.toStrictEqual(headOffice('head-office-2'));

    expect(localStorage.getItem('headOfficeId')).toBe('head-office-2');
  });

  it.each([null, 'head-office-1'])('should show the one that another window has created meanwhile', async (id) => {
    if (id) {
      localStorage.setItem('headOfficeId', id);
    }
    const fetchMock = serve({
      'GET /api/management/head-office-1': refuse(404, 'Not found'),
      'POST /api/management': () => {
        localStorage.setItem('headOfficeId', 'head-office-3');
        return headOffice('head-office-2');
      },
      'GET /api/management/head-office-3': headOffice('head-office-3'),
    });

    await expect(openHeadOffice(fetchMock)).resolves.toStrictEqual(headOffice('head-office-3'));

    expect(localStorage.getItem('headOfficeId')).toBe('head-office-3');
  });

  it('should keep the head office when it cannot be loaded', async () => {
    localStorage.setItem('headOfficeId', 'head-office-1');
    const fetchMock = serve({ 'GET /api/management/head-office-1': refuse(503, 'Service Unavailable') });

    await expect(openHeadOffice(fetchMock)).rejects.toMatchObject({ status: 503 });

    expect(sent(fetchMock)).toStrictEqual([]);
    expect(localStorage.getItem('headOfficeId')).toBe('head-office-1');
  });
});
