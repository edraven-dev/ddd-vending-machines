# events

Domain events between the apps, carried by RabbitMQ.

## Configuring

An app imports `EventsModule.forRoot({ appName, url })`. event-store, which only consumes, imports `AmqpModule.forRoot({ appName, url })` from `@vending-machines/events/amqp`. The other options have defaults:

| Option                                                 | Default                                                      | Meaning                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------- |
| `prefetch`                                             | 10                                                           | Messages a subscription handles at a time               |
| `retry`                                                | `{ deliveryLimit: 15, minDelayMs: 2000, maxDelayMs: 60000 }` | Redelivery after a failure, see below                   |
| `publishTimeoutMs`                                     | 10000                                                        | How long a publish waits for the broker's confirm       |
| `startupTimeoutMs`                                     | 10000                                                        | How long startup waits for the first connection attempt |
| `shutdownTimeoutMs`                                    | 10000                                                        | How long shutdown waits for running handlers            |
| `connectTimeoutMs`                                     | 5000                                                         | TCP connect and AMQP handshake timeout                  |
| `heartbeatIntervalInSeconds`, `reconnectTimeInSeconds` | 5, 5                                                         | Connection heartbeat and reconnect delay                |

Each app opens two connections, named `<app>:publisher` and `<app>:consumer`; the consumer connection opens only when the app subscribes to something.

## Publishing

An aggregate applies a `DomainEvent` subclass, and `commit()` publishes it through `EventPublisher`, one event at a time, each confirmed by the broker. The routing key is `event.<eventType>`; the message id is the event id and the message type is the event type. A publish fails, rather than hangs, when the broker doesn't confirm within `publishTimeoutMs`.

Each event class declares a static `eventType` and a zod `payloadSchema`; the constructor refuses a payload the schema rejects.

## Handling

```ts
@OnDomainEvent(BalanceChangedEvent, 'head-office-balance')
export class BalanceChangedHandler implements DomainEventHandler<BalanceChangedEvent> {
  async handle(event: BalanceChangedEvent): Promise<void> {
    // ...
  }
}
```

Provide the class in a module. It consumes from its own queue, `q.<app>.<eventType>.<subscription>`, so two handlers of one event type in an app need different subscription names. A handler must be a singleton, and every decorated class must be provided by some module (the app warns at startup otherwise).

## Delivery contract

- **At least once.** A handler can see an event more than once: after a failure, a lost connection, or a handler that runs past the broker's consumer timeout. Make handlers idempotent, e.g. by recording the event in the inbox (`@vending-machines/events/inbox`) in the handler's transaction.
- **Unordered.** Up to `prefetch` handlers of one subscription run at a time, and retries are delayed.
- **Retries.** When a handler throws, the broker redelivers the message after `minDelayMs` × attempt, at most `maxDelayMs` (2, 4, 6 … 30 s with the defaults), and moves it to `<queue>.dlx` after `deliveryLimit` retries (16 deliveries, about 4 minutes). A lost connection counts as a failed attempt for the messages in flight.
- **Invalid events.** A message that is not an event, has another event type, or a payload its schema rejects goes to `<queue>.dlx` at once.
- **Shutdown.** The app stops consuming, waits up to `shutdownTimeoutMs` for running handlers, and then closes; anything not acked is redelivered.
- **Startup.** An app whose queue or exchange arguments the broker refuses does not start, and logs the broker's reason. An app that cannot reach the broker starts anyway, reports not ready, and subscribes once the broker is back.

## Topology

- `ex.vending-machines.events` (topic), with the alternate exchange `ex.vending-machines.events.unrouted` (fanout) and its queue `q.unrouted`, which keeps events that no queue is bound for.
- One quorum queue per subscription with a delivery limit, delayed retry and at-least-once dead-lettering to `<queue>.dlx` through `ex.vending-machines.events.dlx`.

The lib declares these arguments itself. RabbitMQ refuses to redeclare a queue or exchange with other arguments, so changing one means stopping the apps, letting the queue drain, deleting it (or the exchange), and starting the new version.

## Operating

- Watch the `*.dlx` queues and `q.unrouted`. After fixing the cause, move dead letters back to their queue, e.g. with the management UI's "Move messages" (shovel plugin) to the default exchange with the queue name as routing key.
- `GET /api/health/ready` reports `rabbitmq` down with the reasons: the publisher's state and each subscription's state or the broker's last refusal.

## Tests

- Unit tests: `pnpm turbo run test --filter=@vending-machines/events`.
- Integration tests against a real broker: `pnpm turbo run test:integration --filter=@vending-machines/events`. They expect RabbitMQ from `docker compose up -d`, or `RABBITMQ_URL` and `RABBITMQ_MANAGEMENT_URL`; each spec file works in its own vhost.
