import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { InboxModule } from '@vending-machines/events/inbox';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations, UnitOfWorkProvider } from '@vending-machines/shared/database';
import type { ManagementEnv } from '../../config/management.env';
import { CashMoveMetrics } from './cash-move-metrics';
import CashMoveEntity from './cash-move.entity';
import HeadOfficeEntity from './head-office.entity';
import { MikroOrmConfig } from './mikro-orm-app.config';
import { CashMoveRepositoryProvider } from './mikro-orm-cash-move.repository';
import { HeadOfficeRepositoryProvider } from './mikro-orm-head-office.repository';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({ driver: PostgreSqlDriver, useClass: MikroOrmConfig }),
    MikroOrmModule.forFeature([HeadOfficeEntity, CashMoveEntity]),
    InboxModule,
    OutboxModule,
  ],
  providers: [UnitOfWorkProvider, HeadOfficeRepositoryProvider, CashMoveRepositoryProvider, CashMoveMetrics],
  exports: [UnitOfWorkProvider, HeadOfficeRepositoryProvider, CashMoveRepositoryProvider, InboxModule],
})
export class DatabaseModule implements OnModuleInit {
  constructor(
    private readonly orm: MikroORM,
    private readonly config: ConfigService<ManagementEnv, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) !== 'test') {
      await runMigrations(this.orm);
    } else {
      await this.orm.schema.update();
    }
  }
}
