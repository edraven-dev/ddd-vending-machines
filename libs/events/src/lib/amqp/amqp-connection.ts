import type { LoggerService } from '@nestjs/common';
import { closeWithin } from '@vending-machines/shared/shutdown';
import { type AmqpConnectionManager, connect } from 'amqp-connection-manager';
import type { AmqpOptions } from './amqp.options';
import { messageOf } from './amqp.util';

const CLOSE_TIMEOUT_MS = 1_000;

export type ConnectionRole = 'publisher' | 'consumer';

export const describeUrl = (url: string): string => {
  try {
    const { protocol, host, pathname } = new URL(url);
    return `${protocol}//${host}${pathname || '/'}`;
  } catch {
    return 'an invalid AMQP URL';
  }
};

export const openConnection = (
  options: AmqpOptions,
  role: ConnectionRole,
  logger: LoggerService,
): AmqpConnectionManager => {
  const target = describeUrl(options.url);
  const connection = connect(options.url, {
    heartbeatIntervalInSeconds: options.heartbeatIntervalInSeconds,
    reconnectTimeInSeconds: options.reconnectTimeInSeconds,
    connectionOptions: {
      timeout: options.connectTimeoutMs,
      clientProperties: { connection_name: `${options.appName}:${role}` },
    },
  });
  connection.on('connect', () => logger.log(`Connected to ${target}`));
  connection.on('connectFailed', ({ err }) => logger.error(`Connecting to ${target} failed: ${messageOf(err)}`));
  connection.on('disconnect', ({ err }) =>
    logger.warn(`Disconnected from ${target}: ${err ? messageOf(err) : 'closed'}`),
  );
  connection.on('blocked', ({ reason }) => logger.warn(`The broker blocked the connection: ${reason}`));
  connection.on('unblocked', () => logger.log('The broker unblocked the connection'));
  return connection;
};

// Closing waits for a running attempt to reconnect, and then for the pause before the next one
export const closeConnection = (connection: AmqpConnectionManager | undefined, logger: LoggerService): Promise<void> =>
  closeWithin(CLOSE_TIMEOUT_MS, connection?.close(), 'connection to RabbitMQ', logger);
