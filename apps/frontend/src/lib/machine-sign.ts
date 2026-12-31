/** The end of an id is random, so it tells machines apart, and a machine is easy to find in the logs */
export const machineSign = (kind: string, id: string): string => `${kind} ${id.slice(-4).toUpperCase()}`;
