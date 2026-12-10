import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Module } from '@nestjs/common';
import { MikroOrmOutbox } from './mikro-orm-outbox';
import { Outbox } from './outbox';
import { OutboxEntity } from './outbox.entity';

@Module({
  imports: [MikroOrmModule.forFeature([OutboxEntity])],
  providers: [{ provide: Outbox, useClass: MikroOrmOutbox }],
  exports: [Outbox],
})
export class OutboxModule {}
