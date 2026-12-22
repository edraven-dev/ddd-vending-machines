import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { InboxModule } from '@vending-machines/events/inbox';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations } from '@vending-machines/shared/database';
import ormConfig from '../../database/mikro-orm-app.config';
import CashMoveEntity from './management/cash-move.entity';
import { CashMoveRepositoryProvider } from './management/cash-move.repository';
import HeadOfficeEntity from './management/head-office.entity';
import { HeadOfficeRepositoryProvider } from './management/head-office.repository';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRoot({ ...ormConfig, autoLoadEntities: true }),
    MikroOrmModule.forFeature([HeadOfficeEntity, CashMoveEntity]),
    InboxModule,
    OutboxModule,
  ],
  providers: [HeadOfficeRepositoryProvider, CashMoveRepositoryProvider],
  exports: [HeadOfficeRepositoryProvider, CashMoveRepositoryProvider, InboxModule],
})
export class DatabaseModule implements OnModuleInit {
  constructor(private readonly orm: MikroORM) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV !== 'test') {
      await runMigrations(this.orm);
    } else {
      await this.orm.schema.update();
    }
  }
}
