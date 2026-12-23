import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { InboxModule } from '@vending-machines/events/inbox';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations } from '@vending-machines/shared/database';
import type { ManagementEnv } from '../../config/management.env';
import ormConfig from '../../database/mikro-orm-app.config';
import CashMoveEntity from './management/cash-move.entity';
import { CashMoveRepositoryProvider } from './management/cash-move.repository';
import HeadOfficeEntity from './management/head-office.entity';
import { HeadOfficeRepositoryProvider } from './management/head-office.repository';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({
      driver: PostgreSqlDriver,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ManagementEnv, true>) => ({ ...ormConfig(config), autoLoadEntities: true }),
    }),
    MikroOrmModule.forFeature([HeadOfficeEntity, CashMoveEntity]),
    InboxModule,
    OutboxModule,
  ],
  providers: [HeadOfficeRepositoryProvider, CashMoveRepositoryProvider],
  exports: [HeadOfficeRepositoryProvider, CashMoveRepositoryProvider, InboxModule],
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
