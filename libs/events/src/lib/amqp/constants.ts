export const EXCHANGE_NAME = 'ex.vending-machines.events';
export const INCOMING_EXCHANGE_NAME = `${EXCHANGE_NAME}.incoming`;
export const DEAD_LETTER_EXCHANGE_NAME = `${EXCHANGE_NAME}.dlx`;
export const UNROUTED_EXCHANGE_NAME = `${EXCHANGE_NAME}.unrouted`;
export const UNROUTED_QUEUE_NAME = 'q.unrouted';
export const UNROUTED_QUEUE_MAX_LENGTH = 100_000;
