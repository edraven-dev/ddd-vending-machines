import { DynamicModule, Module } from '@nestjs/common';
import { OutboxMetrics } from './outbox-metrics';
import { OutboxRelay } from './outbox-relay';
import { OUTBOX_RELAY_OPTIONS, type OutboxRelayModuleOptions, resolveOutboxRelayOptions } from './outbox-relay.options';
import { OutboxWakeSubscriber } from './outbox-wake.subscriber';

@Module({})
export class OutboxRelayModule {
  static forRoot(options: OutboxRelayModuleOptions = {}): DynamicModule {
    return {
      module: OutboxRelayModule,
      providers: [
        { provide: OUTBOX_RELAY_OPTIONS, useValue: resolveOutboxRelayOptions(options) },
        OutboxRelay,
        OutboxWakeSubscriber,
        OutboxMetrics,
      ],
    };
  }
}
