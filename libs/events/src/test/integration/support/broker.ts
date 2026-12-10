import amqplib, { type ChannelModel, type ConfirmChannel, type GetMessage, type Options } from 'amqplib';

const amqpUrl = new URL(process.env['RABBITMQ_URL'] ?? 'amqp://rabbitmq:rabbitmq@localhost:5672');
const managementUrl = new URL(process.env['RABBITMQ_MANAGEMENT_URL'] ?? 'http://rabbitmq:rabbitmq@localhost:15672');

export const broker = {
  host: amqpUrl.hostname,
  port: Number(amqpUrl.port || '5672'),
  user: decodeURIComponent(amqpUrl.username),
  password: decodeURIComponent(amqpUrl.password),
};

const authorization = `Basic ${Buffer.from(
  `${decodeURIComponent(managementUrl.username)}:${decodeURIComponent(managementUrl.password)}`,
).toString('base64')}`;

export const managementApi = async (
  method: 'GET' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<unknown> => {
  const init: RequestInit = { method, headers: { authorization, 'content-type': 'application/json' } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  const response = await fetch(new URL(path, managementUrl.origin), init);
  const text = await response.text();
  if (!response.ok && !(method === 'DELETE' && response.status === 404)) {
    throw new Error(`${method} ${path} failed with ${response.status}: ${text}`);
  }
  return text ? JSON.parse(text) : undefined;
};

const connectionNameOf = (connection: unknown): string | undefined => {
  if (typeof connection !== 'object' || connection === null || !('client_properties' in connection)) {
    return undefined;
  }
  const properties = connection.client_properties;
  if (typeof properties !== 'object' || properties === null || !('connection_name' in properties)) {
    return undefined;
  }
  return typeof properties.connection_name === 'string' ? properties.connection_name : undefined;
};

export class TestVhost {
  constructor(readonly name: string) {}

  private get path(): string {
    return encodeURIComponent(this.name);
  }

  async create(): Promise<void> {
    await managementApi('DELETE', `/api/vhosts/${this.path}`);
    await managementApi('PUT', `/api/vhosts/${this.path}`);
    await managementApi('PUT', `/api/permissions/${this.path}/${encodeURIComponent(broker.user)}`, {
      configure: '.*',
      write: '.*',
      read: '.*',
    });
  }

  async delete(): Promise<void> {
    await managementApi('DELETE', `/api/vhosts/${this.path}`);
  }

  url({ host = broker.host, port = broker.port, password = broker.password } = {}): string {
    return `amqp://${encodeURIComponent(broker.user)}:${encodeURIComponent(password)}@${host}:${port}/${this.path}`;
  }

  async setPolicy(name: string, pattern: string, definition: Record<string, unknown>): Promise<void> {
    await managementApi('PUT', `/api/policies/${this.path}/${encodeURIComponent(name)}`, {
      pattern,
      definition,
      'apply-to': 'queues',
    });
  }

  async deletePolicy(name: string): Promise<void> {
    await managementApi('DELETE', `/api/policies/${this.path}/${encodeURIComponent(name)}`);
  }

  async queueArguments(queue: string): Promise<unknown> {
    const details = await this.queueDetails(queue);
    return 'arguments' in details ? details.arguments : undefined;
  }

  async effectivePolicy(queue: string): Promise<unknown> {
    const details = await this.queueDetails(queue);
    return 'effective_policy_definition' in details ? details.effective_policy_definition : undefined;
  }

  async connectionNames(): Promise<string[]> {
    const connections = await managementApi('GET', `/api/vhosts/${this.path}/connections`);
    return Array.isArray(connections) ? connections.map(connectionNameOf).filter((name) => name !== undefined) : [];
  }

  private async queueDetails(queue: string): Promise<object> {
    const details = await managementApi(
      'GET',
      `/api/queues/${this.path}/${encodeURIComponent(queue)}?disable_stats=true`,
    );
    if (typeof details !== 'object' || details === null) {
      throw new Error(`The management API returned no details for ${queue}`);
    }
    return details;
  }
}

export class Inspector {
  private constructor(private readonly connection: ChannelModel) {}

  static async open(vhost: TestVhost): Promise<Inspector> {
    const connection = await amqplib.connect(vhost.url());
    connection.on('error', () => undefined);
    return new Inspector(connection);
  }

  async openChannel(): Promise<ConfirmChannel> {
    const channel = await this.connection.createConfirmChannel();
    channel.on('error', () => undefined);
    return channel;
  }

  async run<T>(operation: (channel: ConfirmChannel) => Promise<T>): Promise<T> {
    const channel = await this.openChannel();
    try {
      return await operation(channel);
    } finally {
      await channel.close().catch(() => undefined);
    }
  }

  async publish(exchange: string, routingKey: string, content: string, options: Options.Publish = {}): Promise<void> {
    await this.run(async (channel) => {
      channel.publish(exchange, routingKey, Buffer.from(content), options);
      await channel.waitForConfirms();
    });
  }

  async get(queue: string): Promise<GetMessage | false> {
    return this.run((channel) => channel.get(queue, { noAck: true }));
  }

  async messageCount(queue: string): Promise<number> {
    return this.run(async (channel) => (await channel.checkQueue(queue)).messageCount);
  }

  async queueExists(queue: string): Promise<boolean> {
    return this.run(async (channel) => {
      await channel.checkQueue(queue);
      return true;
    }).catch(() => false);
  }

  async deleteQueue(queue: string): Promise<void> {
    await this.run((channel) => channel.deleteQueue(queue));
  }

  async deleteExchange(exchange: string): Promise<void> {
    await this.run((channel) => channel.deleteExchange(exchange));
  }

  async close(): Promise<void> {
    await this.connection.close().catch(() => undefined);
  }
}
