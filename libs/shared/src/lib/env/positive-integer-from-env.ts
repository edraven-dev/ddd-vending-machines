const positiveInteger = /^[1-9]\d*$/;

export const positiveIntegerFromEnv = (name: string, fallback: number): number => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return fallback;
  }
  const number = Number(value);
  if (!positiveInteger.test(value) || !Number.isSafeInteger(number)) {
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  }
  return number;
};
