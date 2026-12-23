import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations } from '@vending-machines/shared/database';
import type { SnackMachineEnv } from '../../config/snack-machine.env';
import ormConfig from '../../database/mikro-orm-app.config';
import MoneyUnloadEntity from './snack-machine/money-unload.entity';
import { MoneyUnloadsProvider } from './snack-machine/money-unloads';
import SnackMachineEntity from './snack-machine/snack-machine.entity';
import { SnackMachineRepositoryProvider } from './snack-machine/snack-machine.repository';
import SnackEntity from './snack/snack.entity';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({
      driver: PostgreSqlDriver,
      inject: [ConfigService],
      useFactory: (config: ConfigService<SnackMachineEnv, true>) => ({ ...ormConfig(config), autoLoadEntities: true }),
    }),
    MikroOrmModule.forFeature([SnackMachineEntity, SnackEntity, MoneyUnloadEntity]),
    OutboxModule,
  ],
  providers: [SnackMachineRepositoryProvider, MoneyUnloadsProvider],
  exports: [SnackMachineRepositoryProvider, MoneyUnloadsProvider],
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
