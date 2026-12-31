import { isHttpError } from '@sveltejs/kit';
import { createHeadOffice, type Fetch, getHeadOffice, type HeadOffice } from './api';

const STORAGE_KEY = 'headOfficeId';

const findHeadOffice = async (fetch: Fetch, id: string): Promise<HeadOffice | null> => {
  try {
    const headOffice = await getHeadOffice(fetch, id);
    // An expired one still answers until the hourly job deletes it
    return new Date(headOffice.expiresAt) > new Date() ? headOffice : null;
  } catch (thrown) {
    if (isHttpError(thrown, 404)) {
      return null;
    }
    throw thrown;
  }
};

/** The head office of this browser. The first visit creates it, and so does the next one after it expired. */
export const openHeadOffice = async (fetch: Fetch): Promise<HeadOffice> => {
  const id = localStorage.getItem(STORAGE_KEY);
  const found = id && (await findHeadOffice(fetch, id));
  if (found) {
    return found;
  }
  const created = await createHeadOffice(fetch);
  // Another window may have been faster, and both should show the same one
  const other = localStorage.getItem(STORAGE_KEY);
  if (other && other !== id) {
    return getHeadOffice(fetch, other);
  }
  localStorage.setItem(STORAGE_KEY, created.id);
  return created;
};
