import { DynamicModule, Module } from '@nestjs/common';
import { AMQP_OPTIONS, type AmqpModuleOptions, resolveAmqpOptions } from './amqp.options';
import { AmqpService } from './amqp.service';

@Module({})
export class AmqpModule {
  static forRoot(options: AmqpModuleOptions): DynamicModule {
    return {
      module: AmqpModule,
      global: true,
      providers: [{ provide: AMQP_OPTIONS, useValue: resolveAmqpOptions(options) }, AmqpService],
      exports: [AMQP_OPTIONS, AmqpService],
    };
  }
}
