import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations } from '@vending-machines/shared/database';
import ormConfig from '../../database/mikro-orm-app.config';
import AtmEntity from './atm/atm.entity';
import { AtmRepositoryProvider } from './atm/atm.repository';
import MoneyLoadEntity from './atm/money-load.entity';
import { MoneyLoadsProvider } from './atm/money-loads';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRoot({ ...ormConfig, autoLoadEntities: true }),
    MikroOrmModule.forFeature([AtmEntity, MoneyLoadEntity]),
    OutboxModule,
  ],
  providers: [AtmRepositoryProvider, MoneyLoadsProvider],
  exports: [AtmRepositoryProvider, MoneyLoadsProvider],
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
