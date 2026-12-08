import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Module } from '@nestjs/common';
import { Inbox } from './inbox';
import { InboxEntity } from './inbox.entity';
import { MikroOrmInbox } from './mikro-orm-inbox';

@Module({
  imports: [MikroOrmModule.forFeature([InboxEntity])],
  providers: [{ provide: Inbox, useClass: MikroOrmInbox }],
  exports: [Inbox],
})
export class InboxModule {}
