import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations } from '@vending-machines/shared/database';
import type { AtmEnv } from '../../config/atm.env';
import ormConfig from '../../database/mikro-orm-app.config';
import AtmEntity from './atm/atm.entity';
import { AtmRepositoryProvider } from './atm/atm.repository';
import MoneyLoadEntity from './atm/money-load.entity';
import { MoneyLoadsProvider } from './atm/money-loads';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({
      driver: PostgreSqlDriver,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AtmEnv, true>) => ({ ...ormConfig(config), autoLoadEntities: true }),
    }),
    MikroOrmModule.forFeature([AtmEntity, MoneyLoadEntity]),
    OutboxModule,
  ],
  providers: [AtmRepositoryProvider, MoneyLoadsProvider],
  exports: [AtmRepositoryProvider, MoneyLoadsProvider],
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
