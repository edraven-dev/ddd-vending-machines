import { Logger } from '@nestjs/common';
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

export const loggingContextOf = (options: AmqpOptions, role: ConnectionRole): string =>
  `AmqpService|${options.appName}:${role}`;

export const openConnection = (options: AmqpOptions, role: ConnectionRole): AmqpConnectionManager => {
  const context = loggingContextOf(options, role);
  const target = describeUrl(options.url);
  const connection = connect(options.url, {
    heartbeatIntervalInSeconds: options.heartbeatIntervalInSeconds,
    reconnectTimeInSeconds: options.reconnectTimeInSeconds,
    connectionOptions: {
      timeout: options.connectTimeoutMs,
      clientProperties: { connection_name: `${options.appName}:${role}` },
    },
  });
  connection.on('connect', () => Logger.log(`Connected to ${target}`, context));
  connection.on('connectFailed', ({ err }) =>
    Logger.error(`Connecting to ${target} failed: ${messageOf(err)}`, context),
  );
  connection.on('disconnect', ({ err }) =>
    Logger.warn(`Disconnected from ${target}: ${err ? messageOf(err) : 'closed'}`, context),
  );
  connection.on('blocked', ({ reason }) => Logger.warn(`The broker blocked the connection: ${reason}`, context));
  connection.on('unblocked', () => Logger.log('The broker unblocked the connection', context));
  return connection;
};

// Closing waits for a running attempt to reconnect, and then for the pause before the next one
export const closeConnection = (connection: AmqpConnectionManager | undefined, context: string): Promise<void> =>
  closeWithin(CLOSE_TIMEOUT_MS, connection?.close(), 'connection to RabbitMQ', context);
