# proto

gRPC service definitions (`.proto` files) and their TypeScript interfaces. The apps copy the `.proto` files they serve or call into `dist/assets` at build time (see `tools/tsdown/nest-app.ts`).

Every method takes grpc-js `CallOptions` as its second argument; management passes a deadline with each call (`GRPC_DEADLINE_MS`).

`CreateAtm` and `CreateSnackMachine` answer `ALREADY_EXISTS` if a machine with the id exists, also when two calls with the same id arrive at once. management takes that as success, because only an earlier call of its own can have created the machine. `number` is the machine's place in its head office, starting at 1.

`LoadMoney` and `UnloadMoney` carry an `operation_id` (a UUID v7 minted by management for each cash move). atm and snack-machine apply each id once: a repeated `LoadMoney` changes nothing, and a repeated `UnloadMoney` returns the money recorded the first time. That lets management retry a move whose call timed out without moving the cash twice. The record of an id is deleted with its machine; a repeat then gets `NOT_FOUND`.
