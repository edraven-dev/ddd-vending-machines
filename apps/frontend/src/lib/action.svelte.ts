import { isHttpError } from '@sveltejs/kit';
import type { Resource } from './resource.svelte';

const DOUBLE_CLICK_MS = 400;

/** Answers with a text for the display, or with a function if the text changes later */
type Work = () => Promise<string | (() => string)>;

/** Runs the presses on the keys of a machine and keeps the answer for its display */
export class Action {
  failed = $state(false);
  readonly #changes: () => Resource<unknown>[];
  #answer = $state.raw<string | (() => string)>('');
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
  async run(work: Work): Promise<void> {
    const pressedAt = performance.now();
    const ignored = this.#running || pressedAt - this.#pressedAt < DOUBLE_CLICK_MS;
    this.#pressedAt = pressedAt;
    if (ignored) {
      return;
    }
    this.#running = true;
    await this.queue(work);
    this.#running = false;
  }

  /** Lets a press wait for the ones before it, so that every one counts */
  queue(work: Work): Promise<void> {
    this.#waiting += 1;
    const changes = this.#changes();
    this.#last = this.#last.then(() => this.#do(work, changes));
    return this.#last;
  }

  async #do(work: Work, changes: Resource<unknown>[]): Promise<void> {
    try {
      this.#answer = await work();
      this.failed = false;
    } catch (thrown) {
      this.#answer = isHttpError(thrown) ? thrown.body.message : String(thrown);
      this.failed = true;
    }
    this.#waiting -= 1;
    // Also after an error, because maybe only the answer got lost
    changes.forEach((resource) => void resource.refresh());
  }
}
