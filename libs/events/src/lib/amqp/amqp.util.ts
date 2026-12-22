import { inspect } from 'node:util';

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

export const deferred = <T = void>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
};

export const settleWithin = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export const messageOf = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return inspect(error);
  }
  if (error.message === '' && error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.map((inner: unknown) => messageOf(inner)).join(', ');
  }
  return error.message || error.name;
};

export const replyCodeOf = (error: unknown): number | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'number' ? error.code : undefined;

export const isNack = (error: unknown): boolean => error instanceof Error && error.message === 'message nacked';

export const isIllegalOperation = (error: unknown): boolean =>
  error instanceof Error && error.name === 'IllegalOperationError';
