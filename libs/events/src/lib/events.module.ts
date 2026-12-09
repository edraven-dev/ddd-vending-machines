import { DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { AmqpModule } from './amqp/amqp.module';
import type { AmqpModuleOptions } from './amqp/amqp.options';
import { EventSubscriber } from './event-subscriber';

@Module({})
export class EventsModule {
  static forRoot(options: AmqpModuleOptions): DynamicModule {
    return {
      module: EventsModule,
      imports: [AmqpModule.forRoot(options), DiscoveryModule],
      providers: [EventSubscriber],
    };
  }
}
