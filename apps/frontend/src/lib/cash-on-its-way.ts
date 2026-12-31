import type { Resource } from './resource.svelte';

/** For a display: says that cash is on its way until the amount in the machine changes */
export const cashOnItsWay = (machine: Resource<{ moneyInside: { amount: string } } | undefined>) => {
  const before = machine.current?.moneyInside.amount;
  let arrived = false;
  return (): string => {
    arrived ||= machine.current?.moneyInside.amount !== before;
    return arrived ? '' : 'The cash is on its way';
  };
};
