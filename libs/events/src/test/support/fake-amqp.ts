import type { ConsumeMessage, MessageProperties, Options, Replies } from 'amqplib';
import { EventEmitter } from 'node:events';

type ConsumeCallback = (message: ConsumeMessage | null) => void;

export const illegalOperation = (reason = 'Channel closed'): Error => {
  const error = new Error(reason);
  error.name = 'IllegalOperationError';
  return error;
};

export const brokerRefusal = (message = "PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'"): Error =>
  Object.assign(new Error(message), { code: 406 });

const noProperties: MessageProperties = {
  contentType: undefined,
  contentEncoding: undefined,
  headers: undefined,
  deliveryMode: undefined,
  priority: undefined,
  correlationId: undefined,
  replyTo: undefined,
  expiration: undefined,
  messageId: undefined,
  timestamp: undefined,
  type: undefined,
  userId: undefined,
  appId: undefined,
  clusterId: undefined,
};

let deliveryTags = 0;

export const aMessage = (content = 'event', properties: Partial<MessageProperties> = {}): ConsumeMessage => ({
  content: Buffer.from(content),
  fields: {
    deliveryTag: ++deliveryTags,
    redelivered: false,
    exchange: 'ex',
    routingKey: 'rk',
    consumerTag: 'consumer',
  },
  properties: { ...noProperties, ...properties },
});

export class FakeChannel extends EventEmitter {
  readonly calls: string[] = [];
  closed = false;
  private readonly consumers = new Map<string, { queue: string; onMessage: ConsumeCallback }>();
  private consumerCount = 0;

  readonly assertExchange = vi.fn<
    (exchange: string, type: string, options?: Options.AssertExchange) => Promise<Replies.AssertExchange>
  >(async (exchange) => this.rpc(`assertExchange ${exchange}`, { exchange }));
  readonly assertQueue = vi.fn<(queue: string, options?: Options.AssertQueue) => Promise<Replies.AssertQueue>>(
    async (queue) =>
      this.rpc(`assertQueue ${queue}`, { queue: queue || 'amq.gen-1', messageCount: 0, consumerCount: 0 }),
  );
  readonly bindQueue = vi.fn<(queue: string, source: string, pattern: string) => Promise<Replies.Empty>>(
    async (queue) => this.rpc(`bindQueue ${queue}`, {}),
  );
  readonly bindExchange = vi.fn<(destination: string, source: string, pattern: string) => Promise<Replies.Empty>>(
    async (destination) => this.rpc(`bindExchange ${destination}`, {}),
  );
  readonly prefetch = vi.fn<(count: number, global?: boolean) => Promise<Replies.Empty>>(async (count) =>
    this.rpc(`prefetch ${count}`, {}),
  );
  readonly consume = vi.fn<(queue: string, onMessage: ConsumeCallback) => Promise<Replies.Consume>>(
    async (queue, onMessage) => {
      const reply = this.rpc(`consume ${queue}`, { consumerTag: `consumer-${++this.consumerCount}` });
      this.consumers.set(reply.consumerTag, { queue, onMessage });
      return reply;
    },
  );
  readonly cancel = vi.fn<(consumerTag: string) => Promise<Replies.Cancel>>(async (consumerTag) => {
    const reply = this.rpc(`cancel ${consumerTag}`, { consumerTag });
    this.consumers.delete(consumerTag);
    return reply;
  });
  readonly ack = vi.fn<(message: ConsumeMessage) => void>(() => this.ensureOpen());
  readonly reject = vi.fn<(message: ConsumeMessage, requeue?: boolean) => void>(() => this.ensureOpen());
  readonly nack = vi.fn<(message: ConsumeMessage, allUpTo?: boolean, requeue?: boolean) => void>(() =>
    this.ensureOpen(),
  );

  consumes(queue: string): boolean {
    return [...this.consumers.values()].some((consumer) => consumer.queue === queue);
  }

  deliver(queue: string, content = 'event', properties: Partial<MessageProperties> = {}): ConsumeMessage {
    const [, consumer] = this.consumerOf(queue);
    const message = aMessage(content, properties);
    consumer.onMessage(message);
    return message;
  }

  cancelByBroker(queue: string): void {
    const [consumerTag, consumer] = this.consumerOf(queue);
    this.consumers.delete(consumerTag);
    consumer.onMessage(null);
  }

  close(): void {
    this.closed = true;
    this.emit('close');
  }

  private consumerOf(queue: string): [string, { queue: string; onMessage: ConsumeCallback }] {
    const entry = [...this.consumers.entries()].find(([, consumer]) => consumer.queue === queue);
    if (!entry) {
      throw new Error(`Nothing consumes ${queue}`);
    }
    return entry;
  }

  private rpc<T>(call: string, reply: T): T {
    this.ensureOpen();
    this.calls.push(call);
    return reply;
  }

  private ensureOpen(): void {
    if (this.closed) {
      throw illegalOperation();
    }
  }
}

export interface FakeChannelOptions {
  name?: string;
  confirm?: boolean;
  publishTimeout?: number;
  setup?: (channel: FakeChannel) => Promise<void>;
}

export class FakeChannelWrapper extends EventEmitter {
  readonly publish = vi.fn<
    (exchange: string, routingKey: string, content: Buffer, options?: Options.Publish) => Promise<boolean>
  >(async () => true);

  constructor(readonly options: FakeChannelOptions) {
    super();
  }

  async connect(channel: FakeChannel): Promise<void> {
    try {
      await this.options.setup?.(channel);
    } catch (error) {
      this.emit('error', error, { name: this.options.name });
    }
  }
}

export class FakeConnectionManager extends EventEmitter {
  readonly wrappers: FakeChannelWrapper[] = [];
  readonly close = vi.fn<() => Promise<void>>(async () => undefined);

  constructor(
    readonly url: string,
    readonly options: unknown,
  ) {
    super();
  }

  get wrapper(): FakeChannelWrapper {
    const [wrapper] = this.wrappers;
    if (!wrapper) {
      throw new Error('No channel was created');
    }
    return wrapper;
  }

  createChannel(options: FakeChannelOptions): FakeChannelWrapper {
    const wrapper = new FakeChannelWrapper(options);
    this.wrappers.push(wrapper);
    return wrapper;
  }

  async connect(channel = new FakeChannel()): Promise<FakeChannel> {
    this.emit('connect', { connection: {}, url: this.url });
    await this.wrapper.connect(channel);
    return channel;
  }

  failToConnect(reason: Error | string = 'connect ECONNREFUSED 127.0.0.1:5672'): void {
    this.emit('connectFailed', { err: typeof reason === 'string' ? new Error(reason) : reason, url: this.url });
  }

  disconnect(channel?: FakeChannel, error: Error = new Error('Socket closed')): void {
    channel?.close();
    this.emit('disconnect', { err: error });
  }

  block(reason = 'low on memory'): void {
    this.emit('blocked', { reason });
  }

  unblock(): void {
    this.emit('unblocked');
  }
}

export const connections: FakeConnectionManager[] = [];

export const fakeConnect = vi.fn<(url: string, options: unknown) => FakeConnectionManager>((url, options) => {
  const connection = new FakeConnectionManager(url, options);
  connections.push(connection);
  return connection;
});

export const lastConnection = (): FakeConnectionManager => {
  const connection = connections.at(-1);
  if (!connection) {
    throw new Error('No connection was opened');
  }
  return connection;
};

export const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
