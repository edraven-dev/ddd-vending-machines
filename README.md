# VendingMachines

A pnpm workspace orchestrated by [Turborepo](https://turborepo.com). Everything is ESM:

- `apps/atm`, `apps/management`, `apps/snack-machine`, `apps/event-store`, `apps/event-streams`: NestJS 12 services, each bundled by [tsdown](https://tsdown.dev) (Rolldown + Oxc) into `dist` and started with `dist/main.mjs`
- `apps/frontend`: SvelteKit 3 static app
- `libs/config`, `libs/events`, `libs/health`, `libs/logger`, `libs/proto`, `libs/shared`, `libs/telemetry`: TypeScript source packages (`@vending-machines/*`) that the apps bundle

Relative imports don't use `.js` suffixes: tsdown and Vitest resolve them, and TypeScript uses `moduleResolution: "bundler"`.

## Setup

Use the Node.js version from `.nvmrc` and the pnpm version from `packageManager` in `package.json`, then run:

```sh
pnpm install
docker compose up -d   # database (Postgres), job-store (Valkey), broker (RabbitMQ)
```

Any Compose-compatible tool works the same way, e.g. `podman compose up -d`. `compose.yaml` and the `Containerfile` name their images in full (`docker.io/...`), so no short-name registry setup is needed.

Each service reads its settings from `apps/<app>/.env` (see `.env.example`). Unset ones have defaults. With `pnpm dev`, the frontend expects snack-machine on port 3000 (the default), atm on 3100, management on 3200 and event-streams on 3400, so set `PORT` for the last three. event-store needs a free one too, e.g. 3300. A service with an invalid setting doesn't start and logs what is wrong; [libs/config](libs/config/README.md) describes how to add and read one.

Shared dependency versions live in the `catalog` of `pnpm-workspace.yaml`; packages reference them as `"catalog:"`, so bump a version there to update every app at once.

## Common tasks

```sh
pnpm dev --filter atm              # run one app: rebuild on change and restart it
pnpm dev                           # run every app
pnpm build                         # build everything (Turborepo caches unchanged packages)
pnpm lint                          # oxlint, type-aware
pnpm typecheck                     # tsc (svelte-check for the frontend)
pnpm test                          # Vitest
pnpm turbo run test:integration    # suites against RabbitMQ, Postgres and Valkey (docker compose up -d)
pnpm format                        # oxfmt (pnpm format:check in CI)
pnpm turbo run test --filter=atm   # any task for one package
```

`--filter=...@vending-machines/shared` selects a lib and every package that depends on it, and `--affected` limits a run to packages changed on the current branch. Pre-commit runs `oxlint --fix` and `oxfmt` on staged files.

## Layers

The source of a NestJS app is sorted into three layers. Imports only point from `infrastructure` to `application` to `domain`:

- `domain`: the aggregates, their factories and the interfaces of their repositories. event-store and event-streams have none, because they only store events or pass them on
- `application`: the use cases, i.e. the command, query and event handlers and the services, and in `ports` the interfaces of what else they need
- `infrastructure`: one folder per technology (`http`, `grpc`, `jobs`, `messaging`, `persistence`), with the controllers and jobs that start a use case and the classes that implement the interfaces

`bootstrap.ts`, `app.module.ts` and the feature module connect the layers, so they may import all of them. Only they and the infrastructure read the settings of the app in `config`. `main.ts` starts the [telemetry](libs/telemetry/README.md) and loads `bootstrap.ts` after it.

The domain needs no framework. Even its factories have no `@Injectable()`: Nest creates them without it as long as their constructor takes nothing. Use cases know Nest's `Injectable` and `Logger` and `@nestjs/cqrs`, but no MikroORM, HTTP or gRPC. They run a transaction through `UnitOfWork`. Only query handlers don't: they read in the database context of an HTTP request, so anything else has to start them inside `UnitOfWork.run`. All use cases throw our own errors, e.g. `EntityNotFoundException`, which the exception filters turn into an HTTP or gRPC answer.

A port is an interface and a symbol of the same name. The class that implements it is provided under that symbol, so a use case gets it by naming the interface in its constructor:

```ts
export interface AtmGateway {
  create(): Promise<Id>;
}

export const AtmGateway = Symbol('AtmGateway');
```

Import a port with `import`, not `import type`: the type check accepts both, but with the latter Nest can't tell what to inject and the app doesn't start.

The entry points of `libs/shared` and `libs/events` follow the layers: the domain may only import `@vending-machines/shared` and `@vending-machines/events`, use cases also `/application` of both, and the infrastructure all of them.

Lint refuses an import that a layer may not have. What the domain and the use cases may import is listed under `no-restricted-imports` in `.oxlintrc.json`.

## Database migrations

Each NestJS app has its own MikroORM migrations, except event-streams, which has no database. The CLI reads the app's `.env` itself, with the same checks as the app, and loads TypeScript through `@oxc-node/core`:

```sh
pnpm --filter atm migration:generate <Name>   # create a migration from entity changes
pnpm --filter atm migration:create <Name>     # create an empty migration (refused while entity changes have no migration)
pnpm --filter atm migration:check             # fail if an entity change has no migration (also runs in CI)
pnpm --filter atm migration:up
```

`migration:generate` and `migration:check` compare the entities with the schema snapshot committed next to the migrations (`src/infrastructure/persistence/migrations/.snapshot-<db>.json`), not with your local database, so they need no database. Commit the snapshot together with each migration. If it conflicts during a rebase, take the target branch's snapshot, delete your migration and generate it again.

The apps also apply pending migrations on startup, in one transaction. Of the limits below only the lock limit applies to it, so a long migration can finish, but one that waits for a lock gives up instead of blocking the table. A migration that opts out of the transaction, e.g. for `create index concurrently`, keeps the statement limit, so apply a long one with the CLI before the deploy.

## Database limits

The apps limit how long they wait for Postgres, so a stuck query fails and rolls back instead of holding its request:

| Variable                    | Default (ms) | Limits                                                     |
| --------------------------- | ------------ | ---------------------------------------------------------- |
| `DB_POOL_TIMEOUT_MS`        | 3000         | getting a connection: waiting for a free one or opening it |
| `DB_LOCK_TIMEOUT_MS`        | 3000         | waiting for a lock                                         |
| `DB_STATEMENT_TIMEOUT_MS`   | 5000         | one statement, including its lock wait                     |
| `DB_TRANSACTION_TIMEOUT_MS` | 6000         | a whole transaction; Postgres closes the connection        |

- A request that hits a limit gets a 500, or `UNKNOWN` over gRPC, like any other database error.
- An app starts only if lock < statement < transaction. Otherwise the shorter limit would always come first and the longer one would never apply.
- It also starts only if pool + transaction is at least 1 s below `HTTP_DRAIN_TIMEOUT_MS`. A request can still arrive during the first second of that time, and it should roll back before its connection is cut. The defaults leave exactly that second, so raise `HTTP_DRAIN_TIMEOUT_MS` together with either limit.
- The outbox relay has no transaction limit, because its transaction stays open while RabbitMQ confirms a batch. The MikroORM CLI has none of the limits.
- Postgres enforces these limits itself, except the one for the pool, so they end nothing once it is gone. An app therefore closes a connection that has been silent for 30 s longer than the transaction limit (36 s with the defaults), except while it applies its migrations at startup.
- The transaction limit needs Postgres 17 or newer. An older server refuses the connection.

## Health checks

Each NestJS app serves [Terminus](https://docs.nestjs.com/reliability/terminus) health checks for Kubernetes probes:

- `GET /api/health/live` runs no checks, so it fails only when the process can't answer or is shutting down
- `GET /api/health/ready` pings Postgres (management also checks Valkey, reported as `redis`; event-store also checks that it can publish to RabbitMQ and consumes its queue; event-streams has no database and checks only its two connections to RabbitMQ) and returns 503 with the reason when one of them is not ready. atm, snack-machine and management don't check RabbitMQ: they keep serving commands while it is down, and their events wait in the outbox

event-store listens on `PORT` for these routes only. The request logger skips both routes.

## Logging

The NestJS apps write one JSON object per line to stdout. In a terminal, e.g. with `pnpm dev`, the lines are readable instead. `context` names the class that logged, `err` is the error with its stack, and `trace_id` belongs to the [trace](#traces-and-metrics) of the request, event or job (a terminal doesn't show it). Each HTTP request under `/api` that atm, management or snack-machine answers ends with a line such as `GET /api/atm/1 200`, with its details and its duration in `params`. Only a request whose body can't be read, e.g. broken JSON, has none.

`NEST_LOG_LEVEL` sets the lowest level to log: `verbose`, `debug`, `log`, `warn`, `error` or `fatal`. Unset, the apps log everything. Nest reads this variable itself, so unlike an invalid setting of ours a wrong value doesn't stop the app: Nest warns about it and logs everything.

[libs/logger](libs/logger/README.md) describes how a class logs and how to test it.

## Traces and metrics

The NestJS apps record traces and metrics with [OpenTelemetry](https://opentelemetry.io). Set `OTEL_EXPORTER_OTLP_ENDPOINT` to the address of a collector, e.g. `http://localhost:4318`, and they send them there. Without it they send nothing. Any backend that takes OTLP works.

The frontend records traces too, so that a trace starts with the click. Build it with `VITE_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, the full address for traces as the browser sees it. `/api/traces`, a path on the frontend's own host, needs no CORS. Without the variable the frontend sends nothing, and its build contains no OpenTelemetry.

A trace holds everything that a click or a request caused, however late: the calls to other apps, the SQL, the events and what their handlers did, also after an event waited in the outbox or a job retried a cash move. Each run of a job has a trace of its own. Health checks have none, and neither have requests with `Accept: text/event-stream`, which is how a browser opens an [event stream](#event-streams).

- **Finding a request:** every HTTP answer that belongs to a trace has its id in the `X-Trace-Id` header. The log lines of the request have it in `trace_id`, even when nothing is sent.
- **Clients:** a request with a `traceparent` header continues the trace of its client. So a client can also choose the id, or switch off the spans of its own requests.
- **Frontend:** a press that sends something is a trace, e.g. `load cash`, and so is the opening of a page, e.g. `open /atm/[id]`. The trace also has the requests that load the head office and the machine again after the press. All other requests, e.g. after an [event](#event-streams), start their trace in the app.
- **Values:** the SQL in the spans has `?` instead of them. Request lines and HTTP spans have the IP address and the user agent of the client.
- **Losses:** an app that crashes sends its traces first. One that is killed can't, and loses its running spans, the finished ones of the last 5 s and up to a minute of metrics. If the collector is away for more than a few seconds, the traces and metrics of that time are lost. The browser sends its spans every 5 s and when its page is hidden. If they don't arrive, e.g. because of an ad blocker, the trace lacks its start and keeps the rest.
- **Locally:** put `VITE_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=/api/traces` into `apps/frontend/.env`. `pnpm dev` passes this path on to a collector at `http://localhost:4318`. For a build, set the variable in the shell, because Turborepo doesn't notice a change in `.env`.

The metrics cover the HTTP requests, the SQL, and Node's event loop, memory and garbage collection. These ones show work that piles up:

| Metric                     | Meaning                                           | Alert on                                                         |
| -------------------------- | ------------------------------------------------- | ---------------------------------------------------------------- |
| `outbox.events.oldest_age` | seconds that the oldest event in the outbox waits | a few minutes: RabbitMQ is down or refuses the event             |
| `outbox.events.pending`    | events in the outbox                              | –                                                                |
| `outbox.events.refused`    | how many of them RabbitMQ has refused             | more than 0 for a few minutes: a queue is full                   |
| `cash_moves.in_flight`     | cash moves that have not ended                    | –                                                                |
| `cash_moves.max_attempts`  | attempts of the move that was tried most often    | 10, i.e. about 10 minutes: atm or snack-machine is down or fails |

atm, snack-machine and management measure their outbox, and management also its cash moves. All replicas of an app report the same numbers, so take the maximum of them, not the sum.

Only RabbitMQ knows the depth of its queues. Its [Prometheus endpoint](https://www.rabbitmq.com/docs/prometheus) reports it for each queue under `/metrics/per-object`; `/metrics` only has the totals. Alert on messages in the `*.dlx` queues and in `q.unrouted`.

The SDK reads its [`OTEL_*` variables](https://opentelemetry.io/docs/languages/sdk-configuration/) itself, so unlike an invalid setting of ours a wrong one doesn't stop the app. [libs/telemetry](libs/telemetry/README.md) describes how the apps set it up.

### Elastic in Kubernetes

The apps need only settings for this. It is written for Elastic 9.6 and its [collector chart](https://www.elastic.co/docs/solutions/observability/get-started/opentelemetry/quickstart/self-managed/k8s), whose collector takes the traces and metrics over OTLP and reads the log lines from the stdout of the containers.

The Deployment of each app:

```yaml
spec:
  template:
    metadata:
      annotations:
        resource.opentelemetry.io/service.name: atm
    spec:
      containers:
        - name: atm
          env:
            - name: OTEL_EXPORTER_OTLP_ENDPOINT
              value: http://opentelemetry-kube-stack-daemon-collector.opentelemetry-operator-system.svc.cluster.local:4318
            - name: OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE
              value: delta
            - name: POD_NAME
              valueFrom: { fieldRef: { fieldPath: metadata.name } }
            - name: POD_NAMESPACE
              valueFrom: { fieldRef: { fieldPath: metadata.namespace } }
            - name: OTEL_RESOURCE_ATTRIBUTES # after the two variables that it uses
              value: k8s.pod.name=$(POD_NAME),k8s.namespace.name=$(POD_NAMESPACE)
```

A second values file for the chart, after the one of Elastic:

```yaml
collectors:
  daemon:
    config:
      processors:
        k8s_attributes:
          extract:
            otel_annotations: true
      receivers:
        filelog:
          operators:
            - id: container-parser # from Elastic's file, because this list replaces that one
              type: container
            - type: json_parser # what Node prints itself is no JSON and stays text
              if: body startsWith "{"
              on_error: send_quiet
              body: attributes.msg
              timestamp:
                parse_from: attributes.time
                layout: '%Y-%m-%dT%H:%M:%S.%LZ'
              severity:
                parse_from: attributes.level
              trace:
                trace_id:
                  parse_from: attributes.trace_id
                span_id:
                  parse_from: attributes.span_id
            - type: flatten
              if: attributes.params != nil
              field: attributes.params
            - type: move
              if: attributes.err?.type != nil
              from: attributes.err.type
              to: attributes["exception.type"]
            - type: move
              if: attributes.err?.message != nil
              from: attributes.err.message
              to: attributes["exception.message"]
            - type: move
              if: attributes.err?.stack != nil
              from: attributes.err.stack
              to: attributes["exception.stacktrace"]
```

What is missing without each of them:

| Setting                           | Without it                                                                                               |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| the endpoint                      | nothing is sent                                                                                          |
| `delta`                           | Elasticsearch before 9.5 drops the durations, and a gauge whose query fails repeats its last value       |
| the resource attributes           | traces and metrics may have no namespace, Deployment or node                                             |
| annotation and `otel_annotations` | log lines can get another service name than the traces                                                   |
| the operators                     | log lines have no trace id, status and duration are only text, and the Errors page of Kibana stays empty |

The traces of the browser come from outside, so they get a receiver and a pipeline of their own in the gateway collector. Anybody can send there, and in Elastic an attribute can choose the service and even the index. So the filter keeps only what the frontend sends. This also goes into the second values file:

```yaml
collectors:
  gateway:
    config:
      receivers:
        otlp/browser:
          protocols:
            http:
              endpoint: ${env:OTEL_K8S_POD_IP}:4319
              traces_url_path: /api/traces # as on the frontend's host, so the route needs no rewrite
              max_request_body_size: 1048576
      processors:
        transform/browser:
          trace_statements: # a group for each level: in a single one, all would run only for spans with events
            - statements:
                - keep_keys(resource.attributes, ["telemetry.sdk.language", "telemetry.sdk.name", "telemetry.sdk.version"])
                - set(resource.attributes["service.name"], "frontend")
            - statements:
                - keep_keys(scope.attributes, [])
                - set(scope.name, "frontend")
            - statements:
                - keep_keys(span.attributes, ["error.type", "http.request.method", "http.response.status_code", "server.address", "server.port", "url.full"])
            - statements:
                - keep_keys(spanevent.attributes, [])
      service:
        pipelines:
          traces/browser:
            receivers: [otlp/browser]
            processors: [transform/browser, batch, elasticapm] # the rest as in the pipeline "traces" of Elastic's file
            exporters: [debug, elasticapm, elasticsearch/otel]
```

The path `/api/traces` of the frontend's host, and nothing else, has to lead to port 4319 of the Service `opentelemetry-kube-stack-gateway-collector`. To check it, open the path in the browser: the collector answers 405, the frontend's host would answer with its start page. Also limit the requests per client in front of it, e.g. with a rate limiting rule in Cloudflare. A browser sends about one every 5 s while somebody uses the page, and repeats a failed one up to 4 times within 10 s.

The annotation, the pod attributes and the route are untested so far, because they need a cluster. Kibana shows its service map only with a Platinum licence.

## Shutdown

On SIGTERM or SIGINT an app lets the work it has started finish, then exits with code 0:

- both health checks answer 503 at once, and every response but an event stream says `Connection: close`, so that clients leave their keep-alive connections before the server closes them
- management stops a running job after the cash move, or the batch of head offices or inbox records, in progress; the next run does the rest. It waits at most `JOB_DRAIN_TIMEOUT_MS` (10000) for a job, or for Valkey when that is down, and then exits without it. The app starts only if this limit is at least 1 s above `GRPC_DEADLINE_MS`, so that the cash move in progress can finish
- event-streams ends its [streams](#event-streams) at once, so that open pages don't hold it up
- the RabbitMQ consumers finish their running handlers and the outbox relay its batch (up to 10 s each). If RabbitMQ has stopped answering, stopping the consumers also takes until its heartbeat times out, at most 15 s after it went silent
- HTTP keeps serving during all of this, and for at least 1 s unless no connection is open. The server then stops accepting connections, closes idle keep-alive connections, waits for the requests in flight and cuts any still running after `HTTP_DRAIN_TIMEOUT_MS` (10000)
- atm and snack-machine refuse new gRPC calls as soon as the outbox relay is done and let the calls in flight finish, for at most `HTTP_DRAIN_TIMEOUT_MS`; management gives each of its calls a deadline (`GRPC_DEADLINE_MS`, 5000)
- the traces and metrics that are left go out, for at most 3 s
- the connections to Postgres and RabbitMQ close last and get 1 s each, so an app also exits when one of them has stopped answering. An unfinished outbox batch is published after the next start, and an unfinished message is delivered again

The delay before the signal and the time allowed before a kill are deployment settings. If everything hangs at once, the limits above add up to about 48 s for management, more than the 30 s that Kubernetes allows by default.

## Cash moves

Loading a head office's cash into an ATM, or unloading a snack machine's money into the head office, spans two databases:

1. management first commits the move to its `cash_move` table (a load also takes the cash out of the head office in that transaction).
2. It then calls atm or snack-machine with the move's id, and deletes the row once the call succeeds.

atm and snack-machine apply each id only once. A repeated unload returns the money recorded the first time. They keep the record of an id until its machine is deleted; a repeat then gets a 404.

- **Retries:** a call that fails with anything but 404 or 400 (a timeout, an outage) leaves the row. A job (`RETRY_CASH_MOVES_CRON`, every minute by default) calls again with the same id until it succeeds or gets a 404. So load-cash and unload-cash answer 202 with `cashMoved: null` then, because the move finishes in the background. The number of attempts has no limit; a move that never succeeds is deleted with its head office.
- **On the pages:** `cashOnItsWay` in the answer of `GET /api/management/<id>` lists the machines whose move hasn't ended. The head office raises an event when a move starts and when it ends, so every open page says which cash is on its way. If only the answer of a call gets lost, the cash has moved, but management learns that with the next retry. Until then the machine stays in the list.
- **Refunds:** a load answered with 404, or with 400 on its first call, gives the cash back to the head office. A 400 on a retry leaves the row, because an earlier call may still be running.
- **Expired head offices:** an hourly job (`PRUNE_HEAD_OFFICES_CRON`) deletes head offices older than 24 h, with their machines. If atm or snack-machine is down at that moment, the other one still deletes its machines, while the head office and its cash stay until a later run. Until then, a retry gets a 404 even if the deleted machine had applied the move: a load is refunded, and an unload is dropped.
- **Monitoring:** management logs a warning for a first call that leaves its move to the background and for each failed retry, and an error on every 10th attempt, with the move, its head office, its machine and the reason. It also logs when a retry succeeds. A retry that gets a 404 is logged as `abandoned` instead of `failed`, because the move ends there. `select * from cash_move` in management's database lists the moves still in flight; `attempts` counts the calls started, so it is 1 while the first call runs. All attempts are in the [trace](#traces-and-metrics) of the request that started the move, and two metrics show whether moves pile up.
- **Schedules:** Valkey holds the schedule of this job and of the two pruning jobs. management checks every minute that all three are still there and creates a missing one again, with a warning, so they come back when Valkey loses its data.

## Adding machines

A head office starts with one ATM and one snack machine and can have up to 10 of each. `POST /api/management/<id>/add-atm` and `POST /api/management/<id>/add-snack-machine` add one more:

1. management checks that the head office exists, hasn't expired and has fewer than 10 of these machines.
2. It calls atm or snack-machine, which creates the machine and answers with its id.
3. It locks the head office, checks again and adds the id to its list.

A new head office gets its first two machines in the same way: management creates both, then saves the head office with their ids.

If the head office refuses the machine in step 3, because it filled up, expired or was deleted in the meantime, management deletes the machine again. After any other failure, such as a lost answer or a crash, a machine that no head office lists can stay in the database of atm or snack-machine. Nobody knows its id and it doesn't count towards the 10, so nothing cleans it up.

## Event streams

event-streams tells an open page about the [domain events](libs/events/README.md) of the head offices, ATMs and snack machines that it shows, whoever caused them. `GET /api/event-streams?aggregateIds=<id>,<id>` answers with a stream of server-sent events:

```
data: {"eventType":"atm.money-taken","aggregateId":"01a2bdf7-17cb-7791-b6e7-54c0be8f44ab"}
```

The page learns only what has changed and has to ask the app that owns it for the new state, so an event that comes twice or out of order does no harm. event-streams reads nothing but the type and the id, so a new kind of event needs no change there.

- **Several instances:** each hears every event through a temporary queue of its own, so it doesn't matter which one a page is connected to.
- **Missed events:** no event is sent again. So a page has to load everything it shows whenever its stream opens. After event-streams has lost RabbitMQ and has it back, it ends all streams, so that the pages do that.
- **Ended streams:** a browser opens a new one by itself after a few seconds, but gives up if the answer isn't a 200, e.g. while no instance is ready. The page then has to open the next one.
- **RabbitMQ down:** the pages hear of no change until it is back, and event-streams isn't ready.
- **Quiet streams:** a `ping` event every 20 s keeps proxies from closing them. A page that gets none knows that its connection is dead.

## Frontend

The frontend is a static site. Its host has to answer every path that isn't a file, e.g. `/atm/<id>`, with `index.html`.

- `/` shows the head office of this browser and its machines. The first visit creates the head office, and the browser keeps only its id. An expired one answers 404, even before the hourly job deletes it. The next visit then creates a new one, and so does an open page as soon as it loads the head office again.
- `/atm/<id>` and `/snack-machine/<id>` are the machines. They work for everybody who has the link.

The sign on a machine ends with the last four characters of its id, so `grep -i` finds the machine in the logs.

A page shows only what a `GET` answered, never what it expects after a press. It loads a head office or a machine again when an [event stream](#event-streams) names it, after each press on it, and every 5 s after a failed request. So the amounts are also right after a lost answer, and a page recovers by itself after an outage. While event-streams is down, it doesn't show what others do until the next press.

CI uploads the code first, then the `index.html` that names it, and deletes the old code last, so the site stays up during a deploy.

## CI and Docker

CircleCI generates its pipeline from `turbo run <task> --affected` (`.circleci/generate-config.sh`), comparing `develop` and `master` against their last deployed commit (the newest `release-dev-*` or `release-*` tag, which the pipeline pushes after a successful deploy) and other branches against their merge-base with `develop`, so only changed packages are built, linted and tested. Packages with a `test:integration` script also get an integration job, which runs with RabbitMQ and Postgres service containers, and with Valkey for management. A deploy updates the k8s manifests only for the images it rebuilt. The frontend is built with the `VITE_*` variables of the CircleCI project, so a new value goes live only with the next change of the frontend. Images are built per app with `podman build --build-arg APP=<app> .` or `docker build -f Containerfile --build-arg APP=<app> .`, which uses `turbo prune` and `pnpm deploy` so each image contains only that app's production dependencies. Docker, Podman and Buildah all read the build context exclusions from `.dockerignore`.

## Upgrade note: withdrawal event

A withdrawal now raises `atm.money-taken`, and no app reads the old `atm.balance-changed` anymore. Before deploying the version that introduced this, in each environment:

1. Stop the traffic of atm. Move the messages in `q.event-store.dlx` and `q.management.atm.balance-changed.head-office-balance.dlx` back to their queues (see "Operating" in [libs/events](libs/events/README.md)), and wait until these four queues and the `outbox` table of atm are empty. Otherwise the head offices miss the fees of these withdrawals.
2. Deploy event-store and management. Deploy atm once the queue `q.management.atm.money-taken.head-office-balance` exists and no old event-store runs, because that one refuses the new event.
3. Delete the old queue and its `.dlx`, because no app declares or reads them anymore.

## Upgrade note: Compose services and Valkey

The Compose services are named after their role: `database` (Postgres), `job-store` (Valkey, which replaces Redis) and `broker` (RabbitMQ). Their containers and volumes have new names too, so the local stack starts empty. Before you start it, remove the old containers with `docker compose down --remove-orphans`, even if they are stopped: running ones hold the ports, and stopped ones still use the old volumes. The old volumes stay until you delete them:

```sh
docker volume rm ddd-vending-machines_postgres_data ddd-vending-machines_redis_data ddd-vending-machines_rabbitmq_data
```

Valkey can't read a dump written by Redis 8, so start it on an empty volume. management creates its schedules again at startup.

## Upgrade note: transactional outbox

atm, snack-machine and management now stage their events in an `outbox` table in their own database, which a migration creates at startup, and publish them from there, so deploying needs no preparation. Before rolling back to an earlier version, stop command traffic and wait until `select count(*) from outbox` returns 0 in the atm, snack-machine and management databases: an earlier version neither publishes nor deletes the events left in it.

## Upgrade note: RabbitMQ topology

The events lib now declares its queues with broker-side retry and its exchange with an alternate exchange. RabbitMQ refuses to redeclare a queue or exchange with other arguments, and an app that hits that refusal does not start. Before deploying the version that introduced this, in each environment:

1. Stop publishing (atm, snack-machine and management traffic), let management and event-store drain their queues, then stop all apps, so that no old instance declares the exchange again.
2. Delete the exchange `ex.vending-machines.events` and the queues `q.event-store` and `q.management.atm.balance-changed.head-office-balance`, e.g. in the management UI. Their `*.dlx` queues have a length limit now, so handle the messages in them and delete those too. Keep `ex.vending-machines.events.dlx`.
3. Deploy and start event-store and management; they declare everything again. Start atm and snack-machine once both queues exist. Otherwise an event can reach only one of the two, and `q.unrouted` doesn't get it.

Locally, `docker compose down -v` also works, but it drops every RabbitMQ, Postgres and Valkey volume. Start the apps in the same order afterwards.

## Upgrade note: BullMQ 6

The management app schedules its prune job with BullMQ 6 job schedulers. BullMQ 6 refuses to start on Redis data left by BullMQ 5 repeatable jobs, so before deploying, delete that queue's keys while management is stopped:

```sh
redis-cli --scan --pattern 'bull:prune-head-offices-queue:*' | xargs -r redis-cli del
```

Locally, `docker compose exec job-store valkey-cli FLUSHALL` does the same.
