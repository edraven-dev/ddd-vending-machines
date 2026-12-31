# proto

gRPC service definitions (`.proto` files) and their TypeScript interfaces. The apps copy the `.proto` files they serve or call into `dist/assets` at build time (see `tools/tsdown/nest-app.ts`).

Every method takes grpc-js `CallOptions` as its second argument; management passes a deadline with each call (`GRPC_DEADLINE_MS`).

Every call that a repeat could apply twice carries an `operation_id`, a UUID v7 minted by management. atm and snack-machine apply each id once, so management can repeat a call that timed out:

- `CreateAtm` and `CreateSnackMachine` make the id of the machine themselves and answer with it. A repeated call answers with the same id, also when both arrive at once.
- A repeated `LoadMoney` changes nothing.
- A repeated `UnloadMoney` returns the money recorded the first time.

The record of an id is deleted with its machine. A repeated `LoadMoney` or `UnloadMoney` then gets `NOT_FOUND`, and a repeated `CreateAtm` or `CreateSnackMachine` creates a new machine.
