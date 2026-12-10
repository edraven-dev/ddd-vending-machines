# proto

gRPC service definitions (`.proto` files) and their TypeScript interfaces. The apps copy the `.proto` files they serve or call into `dist/assets` at build time (see `tools/tsdown/nest-app.ts`).

Every method takes grpc-js `CallOptions` as its second argument; management passes a deadline with each call (`GRPC_DEADLINE_MS`).
