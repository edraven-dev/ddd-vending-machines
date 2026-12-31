/** For a display: says that cash is on its way until the amount changes at the place where it arrives */
export const cashOnItsWay = (amount: () => string | undefined) => {
  const before = amount();
  let arrived = false;
  return (): string => {
    arrived ||= amount() !== before;
    return arrived ? '' : 'The cash is on its way';
  };
};
