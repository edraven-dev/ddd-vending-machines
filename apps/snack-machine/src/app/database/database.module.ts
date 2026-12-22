import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { OutboxModule } from '@vending-machines/events/outbox';
import { runMigrations } from '@vending-machines/shared/database';
import ormConfig from '../../database/mikro-orm-app.config';
import MoneyUnloadEntity from './snack-machine/money-unload.entity';
import { MoneyUnloadsProvider } from './snack-machine/money-unloads';
import SnackMachineEntity from './snack-machine/snack-machine.entity';
import { SnackMachineRepositoryProvider } from './snack-machine/snack-machine.repository';
import SnackEntity from './snack/snack.entity';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRoot({ ...ormConfig, autoLoadEntities: true }),
    MikroOrmModule.forFeature([SnackMachineEntity, SnackEntity, MoneyUnloadEntity]),
    OutboxModule,
  ],
  providers: [SnackMachineRepositoryProvider, MoneyUnloadsProvider],
  exports: [SnackMachineRepositoryProvider, MoneyUnloadsProvider],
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
