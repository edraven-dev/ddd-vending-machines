import { DynamicModule, type FactoryProvider, Module } from '@nestjs/common';
import { AmqpConsumer } from './amqp-consumer';
import { AmqpPublisher } from './amqp-publisher';
import { AMQP_OPTIONS, type AmqpModuleOptions, resolveAmqpOptions } from './amqp.options';
import { AmqpService } from './amqp.service';

export type AmqpModuleAsyncOptions = Pick<FactoryProvider<AmqpModuleOptions>, 'inject' | 'useFactory'>;

@Module({})
export class AmqpModule {
  static forRootAsync({ inject = [], useFactory }: AmqpModuleAsyncOptions): DynamicModule {
    return {
      module: AmqpModule,
      global: true,
      providers: [
        {
          provide: AMQP_OPTIONS,
          inject,
          useFactory: async (...args: unknown[]) => resolveAmqpOptions(await useFactory(...args)),
        },
        AmqpConsumer,
        AmqpPublisher,
        AmqpService,
      ],
      exports: [AMQP_OPTIONS, AmqpService],
    };
  }
}
