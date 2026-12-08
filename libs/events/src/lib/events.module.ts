import { DynamicModule, Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { AmqpModule } from './amqp/amqp.module';
import type { AmqpModuleOptions } from './amqp/amqp.options';
import { EventPublisher } from './event-publisher';
import { EventSubscriber } from './event-subscriber';
import { ExplorerService } from './services/explorer.service';

@Module({})
export class EventsModule {
  static forRoot(options: AmqpModuleOptions): DynamicModule {
    return {
      module: EventsModule,
      imports: [AmqpModule.forRoot(options), CqrsModule],
      providers: [EventPublisher, EventSubscriber, ExplorerService],
    };
  }
}
