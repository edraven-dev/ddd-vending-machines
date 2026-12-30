import { Client, credentials, Metadata } from '@grpc/grpc-js';
import { loadSync, type ServiceDefinition } from '@grpc/proto-loader';

interface CallOptions {
  metadata?: Record<string, string>;
  deadlineMs?: number;
}

/** `proto` is relative to libs/proto/src/lib. */
export const loadService = (proto: string, serviceName: string) =>
  loadSync(`${import.meta.dirname}/../../libs/proto/src/lib/${proto}`)[serviceName] as ServiceDefinition;

/** A client that also sends metadata, which the ones of our apps don't. */
export const grpcClient = (url: string, proto: string, serviceName: string) => {
  const service = loadService(proto, serviceName);
  const client = new Client(url, credentials.createInsecure());
  return {
    call: (method: string, request: object, { metadata = {}, deadlineMs = 10_000 }: CallOptions = {}) =>
      new Promise<unknown>((resolve, reject) => {
        const { path, requestSerialize, responseDeserialize } = service[method];
        client.makeUnaryRequest(
          path,
          requestSerialize,
          responseDeserialize,
          request,
          Metadata.fromHttp2Headers(metadata),
          { deadline: Date.now() + deadlineMs },
          (error, response) => (error ? reject(error) : resolve(response)),
        );
      }),
    close: () => client.close(),
  };
};
