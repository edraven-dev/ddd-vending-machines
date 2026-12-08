import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { AmqpConsumer, type Subscription } from './amqp-consumer';
import { AmqpPublisher, type PublishProperties } from './amqp-publisher';
import { AMQP_OPTIONS, type AmqpOptions } from './amqp.options';

@Injectable()
export class AmqpService
  implements OnModuleInit, OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly publisher: AmqpPublisher;
  private readonly consumer: AmqpConsumer;

  constructor(@Inject(AMQP_OPTIONS) options: AmqpOptions) {
    this.publisher = new AmqpPublisher(options);
    this.consumer = new AmqpConsumer(options);
  }

  onModuleInit(): void {
    this.publisher.open();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.publisher.waitForFirstAttempt();
  }

  publish(routingKey: string, content: Buffer, properties?: PublishProperties): Promise<void> {
    return this.publisher.publish(routingKey, content, properties);
  }

  subscribe(subscription: Subscription): Promise<void> {
    return this.consumer.subscribe(subscription);
  }

  readiness(): string[] {
    const publisher = this.publisher.readiness();
    const consumer = this.consumer.readiness();
    return publisher === undefined ? consumer : [publisher, ...consumer];
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.consumer.drain();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumer.close();
    await this.publisher.close();
  }
}
