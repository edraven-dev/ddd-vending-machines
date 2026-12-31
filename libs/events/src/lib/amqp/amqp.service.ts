import {
  BeforeApplicationShutdown,
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { AmqpConsumer, type Listener, type Subscription } from './amqp-consumer';
import { AmqpPublisher, type PublishProperties } from './amqp-publisher';

@Injectable()
export class AmqpService
  implements OnModuleInit, OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown
{
  constructor(
    private readonly publisher: AmqpPublisher,
    private readonly consumer: AmqpConsumer,
  ) {}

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

  listen(listener: Listener): void {
    this.consumer.listen(listener);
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
