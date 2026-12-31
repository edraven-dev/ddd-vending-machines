import { isHttpError } from '@sveltejs/kit';
import type { Fetch } from './api';
import type { Resource } from './resource.svelte';
import { traced } from './tracing';

const DOUBLE_CLICK_MS = 400;

/** A text for the display, or a function if the text changes later */
type Answer = string | (() => string);
type Work = (fetch: Fetch) => Promise<Answer>;

/** Runs the presses on the keys of a machine and keeps the answer for its display */
export class Action {
  failed = $state(false);
  readonly #changes: () => Resource<unknown>[];
  #answer = $state.raw<Answer>('');
  #waiting = $state(0);
  #last = Promise.resolve();
  #running = false;
  #pressedAt = -Infinity;

  /** The resources that a press may change are loaded again after each one. */
  constructor(changes: () => Resource<unknown>[]) {
    this.#changes = changes;
  }

  get message(): string {
    return typeof this.#answer === 'function' ? this.#answer() : this.#answer;
  }

  get busy(): boolean {
    return this.#waiting > 0;
  }

  /** Ignores a press while another one runs and right after it, so that a double click counts once */
  async run(name: string, work: Work): Promise<void> {
    const pressedAt = performance.now();
    const ignored = this.#running || pressedAt - this.#pressedAt < DOUBLE_CLICK_MS;
    this.#pressedAt = pressedAt;
    if (ignored) {
      return;
    }
    this.#running = true;
    await this.queue(name, work);
    this.#running = false;
  }

  /** Lets a press wait for the ones before it, so that every one counts */
  queue(name: string, work: Work): Promise<void> {
    this.#waiting += 1;
    const changes = this.#changes();
    const last = this.#last;
    const answer = traced(name, fetch, async (fetch) => {
      await last;
      try {
        return await work(fetch);
      } finally {
        // Also after an error, because maybe only the answer got lost
        changes.forEach((resource) => void resource.refresh(fetch));
      }
    });
    this.#last = this.#show(answer);
    return this.#last;
  }

  async #show(answer: Promise<Answer>): Promise<void> {
    try {
      this.#answer = await answer;
      this.failed = false;
    } catch (thrown) {
      this.#answer = isHttpError(thrown) ? thrown.body.message : String(thrown);
      this.failed = true;
    }
    this.#waiting -= 1;
  }
}
