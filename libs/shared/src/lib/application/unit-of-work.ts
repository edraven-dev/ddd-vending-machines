export interface UnitOfWork {
  /** Runs the work in a transaction of its own, also within another `run`, and rolls it back if the work fails. */
  run<T>(work: () => Promise<T>): Promise<T>;
}

export const UnitOfWork = Symbol('UnitOfWork');
