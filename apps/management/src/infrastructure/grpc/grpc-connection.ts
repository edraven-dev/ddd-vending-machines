import { ClientProxyFactory, type GrpcOptions, Transport } from '@nestjs/microservices';
import { finalize, type Observable } from 'rxjs';

/** Gives every call its own connection. A shared one is still used long after its server has died without a word. */
export const connectPerCall =
  <Service extends object>(name: string, options: GrpcOptions['options']) =>
  <T>(call: (service: Service) => Observable<T>): Observable<T> => {
    const client = ClientProxyFactory.create({
      transport: Transport.GRPC,
      // By default, grpc-js gives all clients of an address the same connection
      options: { ...options, channelOptions: { 'grpc.use_local_subchannel_pool': 1 } },
    });
    return call(client.getService<Service>(name)).pipe(finalize(() => client.close()));
  };
