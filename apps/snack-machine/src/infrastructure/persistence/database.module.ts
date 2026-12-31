import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations, UnitOfWorkProvider } from '@vending-machines/shared/database';
import type { SnackMachineEnv } from '../../config/snack-machine.env';
import { MikroOrmConfig } from './mikro-orm-app.config';
import { MoneyUnloadsProvider } from './mikro-orm-money-unloads';
import { SnackMachineCreationsProvider } from './mikro-orm-snack-machine-creations';
import { SnackMachineRepositoryProvider } from './mikro-orm-snack-machine.repository';
import MoneyUnloadEntity from './money-unload.entity';
import SnackMachineCreationEntity from './snack-machine-creation.entity';
import SnackMachineEntity from './snack-machine.entity';
import SnackEntity from './snack.entity';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({ driver: PostgreSqlDriver, useClass: MikroOrmConfig }),
    MikroOrmModule.forFeature([SnackMachineEntity, SnackMachineCreationEntity, SnackEntity, MoneyUnloadEntity]),
    OutboxModule,
  ],
  providers: [UnitOfWorkProvider, SnackMachineRepositoryProvider, SnackMachineCreationsProvider, MoneyUnloadsProvider],
  exports: [UnitOfWorkProvider, SnackMachineRepositoryProvider, SnackMachineCreationsProvider, MoneyUnloadsProvider],
})
export class DatabaseModule implements OnModuleInit {
  constructor(
    private readonly orm: MikroORM,
    private readonly config: ConfigService<SnackMachineEnv, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) !== 'test') {
      await runMigrations(this.orm);
    } else {
      await this.orm.schema.update();
    }
  }
}
