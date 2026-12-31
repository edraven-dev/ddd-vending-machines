import { BatchSpanProcessor, type ReadableSpan } from '@opentelemetry/sdk-trace';
import type { Fetch } from '#lib/api.ts';

export const lost = new TypeError('Failed to fetch');

export const refuse = (statusCode: number, message: string | string[]) =>
  Response.json({ statusCode, message }, { status: statusCode });

/** Answers from a table such as { 'GET /api/atm/1': atm }. A function in it is called, null is an answer without a body */
export const serve = (answers: Record<string, unknown>) =>
  vi.fn<Fetch>(async (path, { method = 'GET' }) => {
    const entry = answers[`${method} ${path}`];
    const answer: unknown = await (typeof entry === 'function' ? entry() : entry);
    if (answer instanceof Error) {
      throw answer;
    }
    if (answer instanceof Response) {
      return answer.clone();
    }
    return answer === null ? new Response(null, { status: 204 }) : Response.json(answer);
  });

/** What was sent to change something */
export const sent = ({ mock }: ReturnType<typeof serve>) =>
  mock.calls.flatMap(([path, { method, body }]) =>
    method ? [[method, path, body as string].filter(Boolean).join(' ')] : [],
  );

/** Switches the traces on for one test and returns the spans that would be sent */
export const recordSpans = (): ReadableSpan[] => {
  const spans: ReadableSpan[] = [];
  vi.stubEnv('VITE_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', 'http://collector.test/v1/traces');
  const onEnd = vi.spyOn(BatchSpanProcessor.prototype, 'onEnd').mockImplementation((span) => void spans.push(span));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    onEnd.mockRestore();
  });
  return spans;
};

/** The names of the presses and pages that were traced */
export const traceNames = (spans: ReadableSpan[]) =>
  spans.filter(({ parentSpanContext }) => !parentSpanContext).map(({ name }) => name);

/** jsdom has none */
export class FakeEventSource extends EventTarget {
  static all: FakeEventSource[] = [];
  closed = false;

  constructor(readonly url: string) {
    super();
    FakeEventSource.all.push(this);
  }

  static get last(): FakeEventSource {
    const last = FakeEventSource.all.at(-1);
    assert(last, 'there should be an event stream');
    return last;
  }

  close(): void {
    this.closed = true;
  }

  emit(type: 'open' | 'ping' | 'error'): void {
    this.dispatchEvent(new Event(type));
  }

  tell(aggregateId: string): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ eventType: 'changed', aggregateId }) }));
  }
}

const textOf = (element?: Element | null) => element?.textContent.replaceAll(/\s+/g, ' ').trim();

export const textIn = (selector: string) => textOf(document.querySelector(selector));

const nameOf = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden=true]').forEach((hidden) => hidden.remove());
  return element.ariaLabel ?? textOf(copy);
};

export const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll('button')].find((element) => nameOf(element) === name);
  assert(found, `there should be a "${name}" button`);
  return found;
};

/** What the display next to a button says about the last press */
export const message = (name: string) => {
  let place: Element | null = button(name);
  while (place && !place.querySelector('[role=status]')) {
    place = place.parentElement;
  }
  return textOf(place?.querySelector('[role=status]'));
};
