import { DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { AmqpModule, type AmqpModuleAsyncOptions } from './amqp/amqp.module';
import { EventSubscriber } from './event-subscriber';

@Module({})
export class EventsModule {
  static forRootAsync(options: AmqpModuleAsyncOptions): DynamicModule {
    return {
      module: EventsModule,
      imports: [AmqpModule.forRootAsync(options), DiscoveryModule],
      providers: [EventSubscriber],
    };
  }
}
