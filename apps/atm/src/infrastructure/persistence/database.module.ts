import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations, UnitOfWorkProvider } from '@vending-machines/shared/database';
import type { AtmEnv } from '../../config/atm.env';
import AtmCreationEntity from './atm-creation.entity';
import AtmEntity from './atm.entity';
import { MikroOrmConfig } from './mikro-orm-app.config';
import { AtmCreationsProvider } from './mikro-orm-atm-creations';
import { AtmRepositoryProvider } from './mikro-orm-atm.repository';
import { MoneyLoadsProvider } from './mikro-orm-money-loads';
import MoneyLoadEntity from './money-load.entity';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({ driver: PostgreSqlDriver, useClass: MikroOrmConfig }),
    MikroOrmModule.forFeature([AtmEntity, AtmCreationEntity, MoneyLoadEntity]),
    OutboxModule,
  ],
  providers: [UnitOfWorkProvider, AtmRepositoryProvider, AtmCreationsProvider, MoneyLoadsProvider],
  exports: [UnitOfWorkProvider, AtmRepositoryProvider, AtmCreationsProvider, MoneyLoadsProvider],
})
export class DatabaseModule implements OnModuleInit {
  constructor(
    private readonly orm: MikroORM,
    private readonly config: ConfigService<AtmEnv, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) !== 'test') {
      await runMigrations(this.orm);
    } else {
      await this.orm.schema.update();
    }
  }
}
