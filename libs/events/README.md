# events

Domain events between the apps: staged in a transactional outbox, carried by RabbitMQ.

`@vending-machines/events` has the events and their base classes. The domain of the apps imports them, so they need no framework. Everything else has an entry point of its own.

## Configuring

An app imports `EventsModule.forRootAsync({ inject, useFactory })` from `@vending-machines/events/amqp`, where the factory returns the options. event-store and event-streams, which only consume, import `AmqpModule.forRootAsync` from there instead. Both modules, and `OutboxRelayModule`, need the `LoggerModule` from `@vending-machines/logger`. `appName` and `url` are required; the other options have defaults:

| Option                                                 | Default                                                      | Meaning                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `prefetch`                                             | 10                                                           | Messages a subscription handles at a time                                  |
| `retry`                                                | `{ deliveryLimit: 15, minDelayMs: 2000, maxDelayMs: 60000 }` | Redelivery after a failure, see below                                      |
| `maxQueueLength`                                       | 100000                                                       | Messages a subscription's queue and its `*.dlx` queue each hold, see below |
| `publishTimeoutMs`                                     | 10000                                                        | How long a publish waits for the broker's confirm                          |
| `startupTimeoutMs`                                     | 10000                                                        | How long startup waits for the first connection attempt                    |
| `shutdownTimeoutMs`                                    | 10000                                                        | How long shutdown waits for running handlers                               |
| `connectTimeoutMs`                                     | 5000                                                         | TCP connect and AMQP handshake timeout                                     |
| `heartbeatIntervalInSeconds`, `reconnectTimeInSeconds` | 5, 5                                                         | Connection heartbeat and reconnect delay                                   |

Each app opens two connections, named `<app>:publisher` and `<app>:consumer`; the consumer connection opens only when the app subscribes or listens to something. management and event-store, which own the queues, read `maxQueueLength` from `AMQP_MAX_QUEUE_LENGTH`.

An app that publishes also uses the outbox (`@vending-machines/events/outbox`, built on MikroORM):

- its `DatabaseModule` imports `OutboxModule`, and its repositories inject `Outbox`;
- its `AppModule` imports `OutboxRelayModule.forRoot()`;
- its MikroORM CLI config lists `OutboxEntity` in `entities` and `entitiesTs`, and `pnpm --filter <app> migration:generate AddOutbox` creates the `outbox` table.

| Option              | Default | Meaning                                                                                                         |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `pollIntervalMs`    | 1000    | How often the relay looks for events when no commit woke it                                                     |
| `batchSize`         | 100     | Events locked and published per batch; a full batch is followed by the next at once                             |
| `maxRetryDelayMs`   | 30000   | How long a refused event waits; also the longest wait after a failed batch, which doubles from `pollIntervalMs` |
| `shutdownTimeoutMs` | 10000   | How long shutdown waits for the running batch                                                                   |

## Publishing

An aggregate applies a `DomainEvent` subclass. Its repository stages the aggregate's events in the outbox before flushing, so they are inserted into the `outbox` table in the same transaction as the aggregate's changes, and clears them once the flush succeeded:

```ts
this.outbox.persist(atm.getUncommittedEvents());
await this.em.flush();
atm.uncommit();
```

`delete` takes the aggregate for the same reason. `Outbox.persist` goes through the unit of work, so like any repository call it needs a request context or a transaction, and it refuses anything that is not a `DomainEvent`.

The relay publishes the rows after their transaction commits: at once, woken by the commit, and every `pollIntervalMs` otherwise. A batch locks up to `batchSize` rows with `for update skip locked`, so replicas never take the same row, publishes them concurrently, each confirmed by the broker or failed within `publishTimeoutMs`, and deletes the confirmed rows in the same transaction. When the broker refuses an event, its row gets a `retry_at` that is `maxRetryDelayMs` ahead; until then batches skip it, and rows that were never refused go first. Any other failure makes the whole relay back off.

The routing key is `event.<eventType>`; the message id is the event id, the message type is the event type, and the timestamp is the event's, in seconds. The body is the event as extended JSON: `eventId`, `eventType`, `schemaVersion`, `timestamp`, `aggregateId`, `aggregateType` and `payload`.

The row also keeps the [trace](../../README.md#traces-and-metrics) of the request in `trace_context`. The event is published in it and carries it in its `traceparent` header, so that its handlers belong to the same trace, however long it waited.

Each event class declares a static `eventType`, `schemaVersion` and zod `payloadSchema`; the constructor refuses a payload the schema rejects.

### Schema versions

`schemaVersion` is the version of the event type's payload schema. A message without it (written before versions existed) counts as version 1.

An event class declares an upcaster for each older version: a function that turns that version's payload into the next one's. A consumer runs an older message through them in order, checks the result with `payloadSchema`, and hands its handler an event of the current version:

```ts
export class SnackBoughtEvent extends DomainEvent<SnackBoughtEventPayload> {
  static override readonly eventType = EventType.SnackBought;
  static override readonly schemaVersion = 2;
  static override readonly payloadSchema = payloadSchema;
  static override readonly upcasters: Upcasters = {
    1: (payload) => ({ snackPrice: null, ...payload }),
  };
}
```

This one is an example. It treats version 1 as having no price, so `snackPrice` is `null` (unknown) when the message has none, and a version 1 message that does have a price keeps it.

A message goes to `<queue>.dlx` at once when its version is newer than the class, when an upcaster is missing or throws, or when the schema rejects the result. event-store saves every event in the version it was sent in.

- Adding an optional field keeps the version. Any other payload change bumps it and needs an upcaster.
- Deploy the apps that handle the event before the ones that publish it. A consumer that gets a version newer than its class dead-letters it; move those messages back once it is deployed.
- `event-schema-versions.spec.ts` snapshots each payload schema under `<eventType>@<schemaVersion>`, so a schema change without a bump fails that test. A bump without an upcaster fails it too.

## Handling

```ts
@OnDomainEvent(BalanceChangedEvent, 'head-office-balance')
export class BalanceChangedHandler implements DomainEventHandler<BalanceChangedEvent> {
  async handle(event: BalanceChangedEvent): Promise<void> {
    // ...
  }
}
```

The decorator and the interface come from `@vending-machines/events/application`. Provide the class in a module. It consumes from its own queue, `q.<app>.<eventType>.<subscription>`, so two handlers of one event type in an app need different subscription names. A handler must be a singleton, and every decorated class must be provided by some module (the app warns at startup otherwise).

## Listening

All instances of an app share the queue of a handler, so only one of them gets an event. What every instance has to hear goes through `AmqpService.listen` from `@vending-machines/events/amqp`, e.g. in event-streams, which passes the events on to [open pages](../../README.md#event-streams):

```ts
this.amqpService.listen({
  routingKey: 'event.#',
  handler: (content) => this.events.next(eventSchema.parse(JSON.parse(content.toString()))),
  onListening: () => this.missed.next(),
});
```

Each instance has a queue of its own, which is gone with its connection. So a listener gets nothing that was sent while it was away, and an event that its handler fails on is only logged. `onListening` is called whenever it starts to listen, also after a lost connection. In an app that also has handlers, their queues come first on each connect, so that they don't miss an event that the listener gets.

## Delivery contract

- **At least once, after the commit.** An event is published only if the transaction that staged it commits, and it stays in the outbox until the broker confirms it. The relay can publish it again, with the same event id, when the app dies between the confirm and the delete or when a confirm is lost. A handler can also see an event again after a failure, a lost connection, or a handler that runs past the broker's consumer timeout. Make handlers idempotent on the event id, e.g. by recording it in the `Inbox` (`@vending-machines/events/application`, provided by the `InboxModule` from `@vending-machines/events/inbox`) in the handler's transaction.
- **RabbitMQ down.** Commands still succeed. Their events wait in the outbox and go out once the broker is back; the relay retries at least every `maxRetryDelayMs`.
- **Full queues.** A subscription's queue holds at most `maxQueueLength` messages, counting those waiting for a retry, and `q.unrouted` at most 100000. When a queue is full the broker refuses the publishes routed to it: those events wait in the outbox, retried every `maxRetryDelayMs` until the consumer catches up, and the others go out as usual. Queues that already received a refused event get it again on each retry, so handlers must dedupe.
- **Unordered.** The relay publishes a batch concurrently and retries failed events later; up to `prefetch` handlers of one subscription run at a time, and retries are delayed.
- **Retries.** When a handler throws, the broker redelivers the message after `minDelayMs` × attempt, at most `maxDelayMs` (2, 4, 6 … 30 s with the defaults), and moves it to `<queue>.dlx` after `deliveryLimit` retries (16 deliveries, about 4 minutes). A lost connection counts as a failed attempt for the messages in flight.
- **Invalid events.** A message that is not an event, has another event type, a schema version that cannot be upcast, or a payload its schema rejects goes to `<queue>.dlx` at once.
- **Shutdown.** The app stops consuming, waits up to `shutdownTimeoutMs` for running handlers and up to the relay's own `shutdownTimeoutMs` for its running batch, and then closes, with 1 s for each connection. Anything not acked is redelivered, and an unfinished batch stays in the outbox.
- **Startup.** An app whose queue or exchange arguments the broker refuses does not start, and logs the broker's reason. An app that cannot reach the broker starts anyway and subscribes once the broker is back; event-store and event-streams report not ready meanwhile.

## Topology

- `ex.vending-machines.events.incoming` (topic) gets every event from the apps and passes it on to `ex.vending-machines.events`.
- `ex.vending-machines.events` (topic), with the alternate exchange `ex.vending-machines.events.unrouted` (fanout) and its queue `q.unrouted`, which keeps events that no queue is bound for. An event that reaches at least one queue doesn't get there. Its length limit is fixed, because every app declares it.
- One quorum queue per subscription with a length limit that refuses publishes when reached, a delivery limit, delayed retry and at-least-once dead-lettering to `<queue>.dlx` through `ex.vending-machines.events.dlx`. The `<queue>.dlx` queue has the same length limit, but drops its oldest message when it is full, so it never holds back its queue.
- One temporary queue per instance for a listener. It is bound to `ex.vending-machines.events.incoming`, because on `ex.vending-machines.events` it would keep events out of `q.unrouted`. RabbitMQ names it `amq.gen-…`, so a user with limited permissions needs them for these names too.

The lib declares these arguments itself. RabbitMQ refuses to redeclare a queue or exchange with other arguments, so changing one, including `maxQueueLength`, means stopping the apps, letting the queue drain, deleting it (or the exchange), and starting the new version. `maxQueueLength` also applies to the `*.dlx` queues, so empty and delete those too. An app that meets the old `q.unrouted` does not start either, so that one needs every app stopped. So does `ex.vending-machines.events`: while it is missing, RabbitMQ confirms events and drops them.

Each app declares only its own queues, and only once it reaches RabbitMQ. If another queue takes an event before that, the app misses it without a trace, e.g. management or event-store a withdrawal. So with a new or emptied RabbitMQ, start event-store and management first, and atm and snack-machine once `q.event-store` and `q.management.atm.balance-changed.head-office-balance` exist.

## Operating

- Watch the `*.dlx` queues and `q.unrouted`. A full `*.dlx` queue loses its oldest message with every new one, and RabbitMQ logs nothing. After fixing the cause, move dead letters back to their queue, e.g. with the management UI's "Move messages" (shovel plugin) to the default exchange with the queue name as routing key.
- Watch the outbox of each publishing app (atm, snack-machine and management) with the metrics `outbox.events.pending`, `outbox.events.refused` and `outbox.events.oldest_age`. It is empty at rest. While it grows with RabbitMQ up, the relay logs the reason. For refused events that is `The broker refused n of m events, retrying them in … ms: <reason>`, at most once every 5 minutes. For anything else it is `Relaying the outbox failed (attempt n), retrying in … ms: <reason>` on the first failed attempt and every tenth after it, and `Relaying the outbox works again after n failed attempts` once it recovers.
- If RabbitMQ has lost its data, stop atm and snack-machine before it is back, and start them once both queues exist (see Topology). The apps connect again by themselves within seconds, so atm could otherwise publish before management has its queue.
- An event the broker keeps refusing (for example while one of its queues is full) stays in the outbox and is published again every `maxRetryDelayMs`. It holds back no other event. Fix the cause and it goes out on its own; deleting its row drops the event.
- Watch each queue's depth against its limit. A full queue means its consumer is down or too slow; a growing `q.unrouted` means that `q.event-store` is missing.
- management prunes inbox records older than 30 days once a day (`PRUNE_INBOX_CRON`, default `0 3 * * *`) through `Inbox.prune(olderThan, limit)`, in batches of 10,000. Move dead letters back within those 30 days: a redriven duplicate whose record was already pruned would be applied a second time.
- `GET /api/health/ready` of event-store and event-streams reports `rabbitmq` down with the reasons: the publisher's state, each subscription's state or the broker's last refusal, and each listener that doesn't listen. atm, snack-machine and management don't check RabbitMQ.
- Before rolling back to a version without the outbox, stop command traffic and wait for an empty outbox in all three databases: that version neither publishes nor deletes the events left in it.

## Tests

- Unit tests: `pnpm turbo run test --filter=@vending-machines/events`.
- Integration tests against RabbitMQ and PostgreSQL: `pnpm turbo run test:integration --filter=@vending-machines/events`. They expect both from `docker compose up -d`, or `RABBITMQ_URL`, `RABBITMQ_MANAGEMENT_URL`, `DB_HOST`, `DB_PORT`, `DB_USER` and `DB_PASSWORD`. Each spec file works in its own vhost; the outbox specs share the `vending_machines_events_test` database, which they create on first use.
