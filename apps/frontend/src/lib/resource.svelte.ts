import { isHttpError } from '@sveltejs/kit';
import type { Fetch } from './api';
import { openEventStream } from './event-stream';

type Get<T> = (fetch: Fetch, id: string) => Promise<T>;

const RETRY_MS = 5_000;

/** A head office or a machine as the server answered it last */
export class Resource<T> {
  readonly id: string;
  current: T;
  /** Set if the last request failed */
  error = $state.raw<unknown>();
  readonly #get: Get<T>;
  #requests = 0;
  #answered = 0;

  constructor(id: string, get: Get<T>, current: T) {
    this.id = id;
    this.#get = get;
    this.current = $state.raw(current);
  }

  /** The request belongs to the trace that `fetch` comes from. */
  async refresh(fetch: Fetch = globalThis.fetch): Promise<void> {
    this.#requests += 1;
    const request = this.#requests;
    const [answer] = await Promise.allSettled([this.#get(fetch, this.id)]);
    // A later request may have been faster
    if (request < this.#answered) {
      return;
    }
    this.#answered = request;
    if (answer.status === 'fulfilled') {
      this.current = answer.value;
      this.error = undefined;
    } else {
      this.error = answer.reason;
    }
  }
}

/** Creates and loads the resource of an id once, so that a machine keeps its state when another one is added. */
export const resourcesOf = <T>(get: Get<T>) => {
  const resources = new Map<string, Resource<T | undefined>>();
  return (id: string, fetch?: Fetch): Resource<T | undefined> => {
    let resource = resources.get(id);
    if (!resource) {
      resource = new Resource<T | undefined>(id, get, undefined);
      resources.set(id, resource);
      void resource.refresh(fetch);
    }
    return resource;
  };
};

/**
 * Loads what a page shows again when it changes or could not be loaded, until the calling component is gone.
 * `own` is the head office or the machine that the page is about.
 */
export const keepUpToDate = (own: Resource<unknown>, others: () => Resource<unknown>[] = () => []): void => {
  const resources = () => [own, ...others()];
  // A string, because it stays equal as long as the page shows the same machines
  const ids = $derived(
    resources()
      .map(({ id }) => id)
      .join(),
  );

  $effect(() =>
    openEventStream(ids, (changed) => {
      void resources()
        .find(({ id }) => id === changed)
        ?.refresh();
    }),
  );

  $effect(() => {
    const timer = setInterval(() => {
      // A deleted machine doesn't come back
      const failed = resources().filter(({ error }) => error && !isHttpError(error, 404));
      failed.forEach((resource) => void resource.refresh());
    }, RETRY_MS);
    return () => clearInterval(timer);
  });

  $effect(() => {
    // Deleted. The page opens again with a new head office, or says that the machine is gone
    if (isHttpError(own.error, 404)) {
      location.reload();
    }
  });
};
