const RETRY_MS = 5_000;
// A ping comes every 20 s
const SILENCE_MS = 45_000;

/**
 * Names the ids that change, and all of them whenever the stream opens, because it doesn't tell what happened before.
 * Returns a function that closes it.
 */
export const openEventStream = (ids: string, changed: (id: string) => void): (() => void) => {
  let source: EventSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const close = () => {
    clearTimeout(timer);
    source?.close();
  };

  const openAgainIn = (delayMs: number) => {
    clearTimeout(timer);
    timer = setTimeout(open, delayMs);
  };

  const open = () => {
    close();
    // Over HTTP/1.1 a browser has only six connections for all tabs
    if (document.hidden) {
      return;
    }

    source = new EventSource(`/api/event-streams?aggregateIds=${ids}`);
    openAgainIn(SILENCE_MS);
    source.addEventListener('open', () => {
      openAgainIn(SILENCE_MS);
      ids.split(',').forEach(changed);
    });
    source.addEventListener('message', ({ data }) => {
      openAgainIn(SILENCE_MS);
      changed(JSON.parse(data).aggregateId);
    });
    source.addEventListener('ping', () => openAgainIn(SILENCE_MS));
    source.addEventListener('error', () => {
      close();
      openAgainIn(RETRY_MS);
    });
  };

  document.addEventListener('visibilitychange', open);
  open();
  return () => {
    document.removeEventListener('visibilitychange', open);
    close();
  };
};
